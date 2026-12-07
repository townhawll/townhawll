import { createLogger } from "@townhawll/observability/logger";
import {
  CatalogueStorageError,
  getCatalogueR2Storage,
  type CatalogueR2Storage,
} from "@townhawll/storage/catalogue-r2";

import {
  cleanupCatalogueMedia,
  matchesCatalogueObject,
} from "./cleanup-catalogue-media.js";
import { databaseTime, type MediaDb } from "./catalogue-media-repository.js";
import {
  cleanupEligibility,
  planMediaObjects,
  readCleanupVersion,
  validCleanupTarget,
  type CleanupVersion,
  type MediaCleanupTarget,
} from "./media-cleanup-repository.js";
import {
  prepareCatalogueMedia,
  type CatalogueMediaRequest,
} from "./prepare-catalogue-media.js";
import { processingProfiles } from "./profiles.js";

type Storage = Pick<
  CatalogueR2Storage,
  "inspectObject" | "deleteObject" | "uploadObject"
>;
type ObjectCheck = { key: string; state: "VERIFIED" | "MISSING" | "CONFLICT" };
type ReconciliationResult = MediaCleanupTarget & {
  durationMs: number;
  active?: boolean;
  objects?: ObjectCheck[];
} & (
    | {
        ok: true;
        outcome:
          | "HEALTHY"
          | "RECOVERABLE"
          | "RECOVERED"
          | "CLEANUP_PENDING"
          | "CLEANUP_RESUMED"
          | "CLEANED"
          | "PROCESSING_IN_PROGRESS"
          | "MANUAL_REVIEW"
          | "CLEANUP_ELIGIBLE";
        cleanupBlocked?: boolean;
      }
    | {
        ok: false;
        outcome: "FAILED" | "INTEGRITY_FAILURE";
        code: string;
        retryable: boolean;
        stage?: string;
        cleanup?: Awaited<ReturnType<typeof cleanupCatalogueMedia>>;
      }
  );

function versionReceipt(version: CleanupVersion) {
  const asset = version.asset;
  return JSON.stringify({
    status: version.status,
    updatedAt: version.updatedAt,
    token: version.claimToken,
    current: asset.currentVersionId,
    revision: asset.lifecycleRevision,
    variants: version.variants.map(({ byteSize, ...variant }) => ({
      ...variant,
      byteSize: byteSize.toString(),
    })),
  });
}

let logger: ReturnType<typeof createLogger> | undefined;

/** Inspect one known version. Resolve only through its original processing or cleanup path when requested. */
export async function reconcileCatalogueMedia(
  db: MediaDb,
  input: MediaCleanupTarget,
  options: { recover?: boolean; signal?: AbortSignal; storage?: Storage } = {},
): Promise<ReconciliationResult> {
  const started = performance.now();
  const target = {
    mediaAssetId: input.mediaAssetId,
    mediaAssetVersionId: input.mediaAssetVersionId,
  };
  let active: boolean | undefined;
  let ownerId: string | undefined;
  const objects: ObjectCheck[] = [];
  const finish = (
    outcome:
      | Omit<
          Extract<ReconciliationResult, { ok: true }>,
          keyof MediaCleanupTarget | "durationMs" | "active" | "objects"
        >
      | Omit<
          Extract<ReconciliationResult, { ok: false }>,
          keyof MediaCleanupTarget | "durationMs" | "active" | "objects"
        >,
  ): ReconciliationResult => {
    const result = {
      ...target,
      ...outcome,
      durationMs: performance.now() - started,
      objects,
      ...(active !== undefined && { active }),
    };
    const context = {
      event: "catalogue_media.reconciliation",
      ...result,
      ownerId,
    };
    if (!result.ok && result.outcome === "INTEGRITY_FAILURE" && active)
      logger?.error(
        context,
        "Active catalogue media failed storage integrity checks",
      );
    else if (!result.ok)
      logger?.warn(
        context,
        "Catalogue media reconciliation could not complete",
      );
    else logger?.info(context, "Catalogue media reconciliation completed");
    return result;
  };
  if (!validCleanupTarget(target))
    return finish({
      ok: false,
      outcome: "FAILED",
      code: "INVALID_REQUEST",
      retryable: false,
    });
  logger ??= createLogger("media-processor", process.stderr);
  const signal = options.signal;
  if (signal?.aborted)
    return finish({
      ok: false,
      outcome: "FAILED",
      code: "CANCELLED",
      retryable: true,
    });

  try {
    const snapshot = await db.$transaction(async (tx) => {
      const record = await readCleanupVersion(tx, target);
      if (!record.ok) return record;
      return {
        ...record,
        plan:
          record.version.status === "DELETED"
            ? null
            : await planMediaObjects(tx, record.version),
      };
    });
    if (!snapshot.ok)
      return finish({
        ok: false,
        outcome: "FAILED",
        code: snapshot.code,
        retryable: false,
      });
    const { version, plan, now } = snapshot;
    active = version.id === version.asset.currentVersionId;
    ownerId = plan?.identity.ownerId;
    const cleanup = cleanupEligibility(version, now);
    if (version.status === "DELETED")
      return finish({ ok: true, outcome: "CLEANED" });
    if (
      version.status === "DELETING" ||
      (version.status !== "READY" && cleanup.eligible)
    ) {
      if (!options.recover)
        return finish({
          ok: true,
          outcome:
            version.status === "DELETING"
              ? "CLEANUP_PENDING"
              : "CLEANUP_ELIGIBLE",
        });
      const result = await cleanupCatalogueMedia(db, target, options);
      return result.ok
        ? finish({ ok: true, outcome: "CLEANUP_RESUMED" })
        : finish({
            ok: false,
            outcome: "FAILED",
            code: result.code,
            retryable: result.retryable,
            cleanup: result,
          });
    }
    if (
      version.status === "PROCESSING" &&
      cleanup.eligible === false &&
      cleanup.code === "PROCESSING_IN_PROGRESS"
    )
      return finish({ ok: true, outcome: "PROCESSING_IN_PROGRESS" });

    let integrityCode: string | null = plan
      ? null
      : "OBJECT_OWNERSHIP_CONFLICT";
    let storage: Storage | undefined;
    if (plan) {
      try {
        storage = options.storage ?? getCatalogueR2Storage();
        for (const object of plan.objects) {
          signal?.throwIfAborted();
          const head = await storage.inspectObject(object.key, signal);
          const state = !head
            ? "MISSING"
            : matchesCatalogueObject(object, head)
              ? "VERIFIED"
              : "CONFLICT";
          objects.push({ key: object.key, state });
        }
      } catch (error) {
        return finish({
          ok: false,
          outcome: "FAILED",
          stage: "storage",
          code: signal?.aborted
            ? "CANCELLED"
            : error instanceof CatalogueStorageError
              ? error.code
              : "STORAGE_VERIFICATION_FAILED",
          retryable:
            signal?.aborted ||
            !(error instanceof CatalogueStorageError) ||
            error.retryable,
        });
      }
      if (objects.some(({ state }) => state === "CONFLICT"))
        integrityCode = "OBJECT_METADATA_CONFLICT";
      else if (
        version.status === "READY" &&
        plan.objects.some(({ variant }) => !variant)
      )
        integrityCode = "VARIANT_RECORD_MISSING";
      else if (
        version.status === "READY" &&
        objects.some(({ state }) => state === "MISSING")
      )
        integrityCode = "STORAGE_OBJECT_MISSING";
    }

    if (version.status === "READY") {
      const consistent = await db.$transaction(async (tx) => {
        const after = await readCleanupVersion(tx, target);
        if (
          !after.ok ||
          versionReceipt(after.version) !== versionReceipt(version)
        )
          return false;
        // Block future activation and rollback using the existing failure fields.
        // The READY status and active pointer are preserved, even on an incident.
        if (
          integrityCode !== null ||
          version.failureStage === "storage-integrity"
        ) {
          await tx.mediaAssetVersion.update({
            where: { id: version.id },
            data: {
              failureStage: integrityCode ? "storage-integrity" : null,
              failureMessage: integrityCode,
              failureRetryable: integrityCode ? false : null,
            },
          });
        }
        return true;
      });
      if (!consistent)
        return finish({
          ok: false,
          outcome: "FAILED",
          code: "RECONCILIATION_TARGET_CHANGED",
          retryable: true,
        });
      return integrityCode
        ? finish({
            ok: false,
            outcome: "INTEGRITY_FAILURE",
            code: integrityCode,
            retryable: false,
          })
        : finish({ ok: true, outcome: "HEALTHY" });
    }
    if (integrityCode)
      return finish({
        ok: false,
        outcome: "INTEGRITY_FAILURE",
        code: integrityCode,
        retryable: false,
      });
    const expiredClaim =
      version.status === "PROCESSING" &&
      !!version.claimExpiresAt &&
      version.claimExpiresAt <= now;
    const recoverable =
      version.status === "PENDING" ||
      (version.status === "FAILED" && version.failureRetryable === true) ||
      expiredClaim;
    if (!recoverable || !plan || !version.providerSourceUrl)
      return finish({
        ok: true,
        outcome: "MANUAL_REVIEW",
        cleanupBlocked: version.cleanupBlocked,
      });
    if (!options.recover)
      return finish({
        ok: true,
        outcome: "RECOVERABLE",
        cleanupBlocked: expiredClaim || version.cleanupBlocked,
      });

    // planMediaObjects already verified the owner, purpose, profile and version.
    const request = {
      ...plan.identity,
      purpose: version.asset.purpose,
      profile: plan.profile,
      profileVersion: processingProfiles[plan.profile].version,
      sourceUrl: version.providerSourceUrl,
      operationId: version.id,
      ...(signal && { signal }),
    } as CatalogueMediaRequest;
    const recovered = await prepareCatalogueMedia(db, request, storage);
    return recovered.ok
      ? finish({
          ok: true,
          outcome: "RECOVERED",
          cleanupBlocked: expiredClaim || version.cleanupBlocked,
        })
      : finish({ ok: false, outcome: "FAILED", ...recovered.failure });
  } catch {
    return finish({
      ok: false,
      outcome: "FAILED",
      code: "RECONCILIATION_DB_FAILED",
      retryable: true,
    });
  }
}

/** Check interrupted work. Resume cleanup through its lease and return approved processing to the queue. */
export async function reconcileInterruptedCatalogueMedia(
  db: MediaDb,
  options: {
    recoverProcessing: boolean;
    signal: AbortSignal;
    storage?: Storage;
  },
) {
  const candidates = await db.$transaction(async (tx) => {
    const now = await databaseTime(tx);
    return tx.mediaAssetVersion.findMany({
      where: {
        selectedBy: null,
        OR: [
          {
            status: "DELETING",
            OR: [{ claimExpiresAt: null }, { claimExpiresAt: { lte: now } }],
          },
          ...(options.recoverProcessing
            ? [
                {
                  selectionRevision: { not: null },
                  dispatchAfter: null,
                  activatedAt: null,
                  OR: [
                    {
                      status: "PROCESSING" as const,
                      claimExpiresAt: { lte: now },
                    },
                    {
                      status: "READY" as const,
                      failureStage: null,
                      updatedAt: { lte: new Date(now.getTime() - 15 * 60_000) },
                    },
                  ],
                },
              ]
            : []),
        ],
      },
      select: {
        id: true,
        mediaAssetId: true,
        status: true,
        updatedAt: true,
        selectionRevision: true,
        claimToken: true,
      },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: 10,
    });
  });
  const counts = {
    discovered: candidates.length,
    processed: 0,
    requeued: 0,
    resumedCleanup: 0,
    failed: 0,
  };
  for (const row of candidates) {
    if (options.signal.aborted) break;
    const result = await reconcileCatalogueMedia(
      db,
      {
        mediaAssetId: row.mediaAssetId,
        mediaAssetVersionId: row.id,
      },
      { ...options, recover: row.status === "DELETING" },
    );
    counts.processed++;
    if (result.ok && result.outcome === "CLEANUP_RESUMED")
      counts.resumedCleanup++;
    if (!result.ok) counts.failed++;
    if (row.status === "DELETING") continue;

    const requeue =
      result.ok &&
      (result.outcome === "RECOVERABLE" || result.outcome === "HEALTHY");
    const unsafe =
      !result.ok &&
      result.outcome === "INTEGRITY_FAILURE" &&
      row.status === "PROCESSING";
    if (!requeue && result.ok) continue;
    // A later selection, claim, or successful activation wins over this snapshot.
    const changed = await db.$transaction((tx) =>
      tx.mediaAssetVersion.updateMany({
        where: {
          id: row.id,
          status: row.status,
          updatedAt: row.updatedAt,
          claimToken: row.claimToken,
          selectionRevision: row.selectionRevision,
          dispatchAfter: null,
          activatedAt: null,
        },
        data: requeue
          ? { dispatchAfter: new Date() }
          : unsafe && !result.ok
            ? {
                status: "FAILED",
                claimToken: null,
                claimExpiresAt: null,
                cleanupBlocked: true,
                failureStage: "storage-integrity",
                failureMessage: result.code,
                failureRetryable: false,
              }
            : { updatedAt: new Date() },
      }),
    );
    if (requeue) counts.requeued += changed.count;
  }
  return { ...counts, cancelled: options.signal.aborted };
}
