import { createLogger } from "@townhawll/observability/logger";
import {
  CatalogueStorageError,
  getCatalogueR2Storage,
  type CatalogueR2Storage,
} from "@townhawll/storage/catalogue-r2";

import type { MediaDb } from "./catalogue-media-repository.js";
import {
  discoverMediaCleanupCandidates,
  ownsMediaCleanup,
  releaseMediaCleanup,
  reserveMediaCleanup,
  validCleanupTarget,
  type MediaCleanupTarget,
  type MediaCleanupCursor,
  type planMediaObjects,
} from "./media-cleanup-repository.js";

export type CleanupStorage = Pick<
  CatalogueR2Storage,
  "inspectObject" | "deleteObject"
>;
type ObjectPlan = NonNullable<
  Awaited<ReturnType<typeof planMediaObjects>>
>["objects"][number];
type ObjectInspection = Awaited<ReturnType<CleanupStorage["inspectObject"]>>;
type FailureCode =
  | "STORAGE_OBJECT_CONFLICT"
  | "DELETE_NOT_CONFIRMED"
  | "CANCELLED"
  | "DELETE_FAILED"
  | "VERIFY_FAILED"
  | "STORAGE_FORBIDDEN"
  | "INVALID_CONFIGURATION"
  | "INVALID_KEY"
  | "INVALID_IMAGE_PAYLOAD"
  | "REQUEST_TIMEOUT"
  | "UPLOAD_FAILED"
  | "CONTENT_CONFLICT";

type ObjectOutcome = { key: string; type: ObjectPlan["type"] } & (
  | { outcome: "DELETED" | "ALREADY_ABSENT" }
  | { outcome: "FAILED"; code: FailureCode; retryable: boolean }
);
type Reservation = Awaited<ReturnType<typeof reserveMediaCleanup>>;
type RejectionCode =
  | Extract<Reservation, { ok: false }>["code"]
  | "INVALID_REQUEST"
  | "CLEANUP_CLAIM_LOST"
  | "RESERVATION_FAILED"
  | "FINALIZATION_FAILED"
  | "OBJECT_DELETION_FAILED"
  | "PARTIAL_DELETION"
  | FailureCode;
type CleanupResult = MediaCleanupTarget & {
  durationMs: number;
  objects: readonly ObjectOutcome[];
} & (
    | {
        ok: true;
        outcome: "CLEANED" | "ALREADY_CLEANED" | "DRY_RUN";
        planned?: readonly {
          type: ObjectPlan["type"];
          key: string;
          knownBytes: string | null;
        }[];
        estimatedKnownBytes?: string;
      }
    | {
        ok: false;
        outcome: "SKIPPED" | "FAILED" | "PARTIAL";
        code: RejectionCode;
        retryable: boolean;
      }
  );

export function matchesCatalogueObject(
  object: ObjectPlan,
  head: NonNullable<ObjectInspection>,
) {
  if (
    head.mimeType !== "image/webp" ||
    !head.byteSize ||
    !Number.isSafeInteger(head.byteSize) ||
    head.byteSize < 0 ||
    !head.contentHash ||
    !/^[a-f0-9]{64}$/.test(head.contentHash)
  )
    return false;
  return (
    !object.variant ||
    (head.mimeType === object.variant.mimeType &&
      BigInt(head.byteSize) === object.variant.byteSize &&
      head.contentHash === object.variant.contentHash)
  );
}

function storageFailure(error: unknown, signal?: AbortSignal) {
  if (signal?.aborted) return { code: "CANCELLED", retryable: true } as const;
  return error instanceof CatalogueStorageError
    ? { code: error.code, retryable: error.retryable }
    : ({ code: "DELETE_FAILED", retryable: true } as const);
}

let logger: ReturnType<typeof createLogger> | undefined;

/** Trusted maintenance operation. The caller supplies a version identity, never an object key. */
export async function cleanupCatalogueMedia(
  db: MediaDb,
  input: MediaCleanupTarget,
  options: {
    dryRun?: boolean;
    signal?: AbortSignal;
    storage?: CleanupStorage;
  } = {},
): Promise<CleanupResult> {
  const started = performance.now();
  const target = {
    mediaAssetId: input.mediaAssetId,
    mediaAssetVersionId: input.mediaAssetVersionId,
    ...(input.titleId !== undefined && { titleId: input.titleId }),
  };
  const objects: ObjectOutcome[] = [];
  const { signal, dryRun = false } = options;
  let reservation: Extract<Reservation, { ok: true }> | undefined;
  function result(
    outcome:
      | Omit<
          Extract<CleanupResult, { ok: true }>,
          keyof MediaCleanupTarget | "durationMs" | "objects"
        >
      | Omit<
          Extract<CleanupResult, { ok: false }>,
          keyof MediaCleanupTarget | "durationMs" | "objects"
        >,
  ): CleanupResult {
    const receipt = {
      ...target,
      ...outcome,
      objects,
      durationMs: performance.now() - started,
    };
    const context = {
      event: "catalogue_media.cleanup",
      ...receipt,
      ownerId: reservation?.plan.identity.ownerId,
      previousStatus: reservation?.status,
      reason: reservation?.reason,
      succeeded: objects.filter((entry) => entry.outcome !== "FAILED").length,
      failed: objects.filter((entry) => entry.outcome === "FAILED").length,
    };
    if (receipt.ok) logger?.info(context, "Catalogue media cleanup completed");
    else
      logger?.warn(context, "Catalogue media cleanup declined or incomplete");
    return receipt;
  }
  if (!validCleanupTarget(target))
    return result({
      ok: false,
      outcome: "SKIPPED",
      code: "INVALID_REQUEST",
      retryable: false,
    });
  logger ??= createLogger("media-processor", process.stderr);
  if (signal?.aborted)
    return result({
      ok: false,
      outcome: "SKIPPED",
      code: "CANCELLED",
      retryable: true,
    });

  try {
    const claimed = await reserveMediaCleanup(db, target, dryRun);
    if (!claimed.ok)
      return claimed.code === "ALREADY_CLEANED"
        ? result({ ok: true, outcome: "ALREADY_CLEANED" })
        : result({
            ok: false,
            outcome:
              claimed.code === "OBJECT_OWNERSHIP_CONFLICT" ||
              claimed.code === "VERSION_OWNERSHIP_CONFLICT"
                ? "FAILED"
                : "SKIPPED",
            code: claimed.code,
            retryable:
              claimed.code === "CLEANUP_IN_PROGRESS" ||
              claimed.code === "REPLACEMENT_PENDING",
          });
    reservation = claimed;
  } catch {
    return result({
      ok: false,
      outcome: "FAILED",
      code: "RESERVATION_FAILED",
      retryable: true,
    });
  }
  const { plan, token } = reservation;
  if (dryRun)
    return result({
      ok: true,
      outcome: "DRY_RUN",
      planned: plan.objects.map(({ type, key, variant }) => ({
        type,
        key,
        knownBytes: variant?.byteSize.toString() ?? null,
      })),
      estimatedKnownBytes: plan.objects
        .reduce((sum, object) => sum + (object.variant?.byteSize ?? 0n), 0n)
        .toString(),
    });

  try {
    const pending: ObjectPlan[] = [];
    // Inspect every target before the first DELETE, so an ownership mismatch or
    // integrity conflict cannot silently become a partial destructive operation.
    const storage = options.storage ?? getCatalogueR2Storage();
    for (const object of plan.objects) {
      const info = { key: object.key, type: object.type };
      try {
        signal?.throwIfAborted();
        const head = await storage.inspectObject(object.key, signal);
        if (!head) objects.push({ ...info, outcome: "ALREADY_ABSENT" });
        else if (!matchesCatalogueObject(object, head))
          objects.push({
            ...info,
            outcome: "FAILED",
            code: "STORAGE_OBJECT_CONFLICT",
            retryable: false,
          });
        else pending.push(object);
      } catch (error) {
        objects.push({
          ...info,
          outcome: "FAILED",
          ...storageFailure(error, signal),
        });
      }
    }
    if (!objects.some((entry) => entry.outcome === "FAILED")) {
      for (const { key, type } of pending) {
        if (!(await ownsMediaCleanup(db, target, token, { deleteKey: key })))
          return result({
            ok: false,
            outcome: "FAILED",
            code: "CLEANUP_CLAIM_LOST",
            retryable: true,
          });
        try {
          signal?.throwIfAborted();
          await storage.deleteObject(key, signal);
          const remaining = await storage.inspectObject(key, signal);
          objects.push(
            remaining
              ? {
                  key,
                  type,
                  outcome: "FAILED",
                  code: "DELETE_NOT_CONFIRMED",
                  retryable: true,
                }
              : { key, type, outcome: "DELETED" },
          );
        } catch (error) {
          objects.push({
            key,
            type,
            outcome: "FAILED",
            ...storageFailure(error, signal),
          });
        }
      }
    }
    const failures = objects.filter((entry) => entry.outcome === "FAILED");
    if (failures.length) {
      const partial = objects.some((entry) => entry.outcome !== "FAILED");
      return result({
        ok: false,
        outcome: partial ? "PARTIAL" : "FAILED",
        code: partial
          ? "PARTIAL_DELETION"
          : (failures[0]?.code ?? "OBJECT_DELETION_FAILED"),
        retryable: failures.every((entry) => entry.retryable),
      });
    }
    if (
      !(await ownsMediaCleanup(db, target, token, {
        finalizeKeys: objects.map(({ key }) => key),
      }))
    )
      return result({
        ok: false,
        outcome: "FAILED",
        code: "CLEANUP_CLAIM_LOST",
        retryable: true,
      });
    return result({ ok: true, outcome: "CLEANED" });
  } catch (error) {
    if (error instanceof CatalogueStorageError)
      return result({
        ok: false,
        outcome: "FAILED",
        ...storageFailure(error, signal),
      });
    return result({
      ok: false,
      outcome: "FAILED",
      code: "FINALIZATION_FAILED",
      retryable: true,
    });
  } finally {
    // If PostgreSQL is unavailable, leave the durable reservation to expire.
    // The token condition prevents an old execution from clearing a newer claim.
    await releaseMediaCleanup(db, target, token).catch(() => undefined);
  }
}

export async function runMediaCleanupBatch(
  db: MediaDb,
  options: {
    limit?: number;
    after?: MediaCleanupCursor;
    dryRun?: boolean;
    signal?: AbortSignal;
    storage?: CleanupStorage;
  } = {},
) {
  const started = performance.now();
  const candidates = await discoverMediaCleanupCandidates(
    db,
    options.limit,
    options.after,
  );
  const results: CleanupResult[] = [];
  for (const candidate of candidates) {
    if (options.signal?.aborted) break;
    results.push(await cleanupCatalogueMedia(db, candidate, options));
  }
  const objects = results.flatMap((entry) => entry.objects);
  return {
    dryRun: options.dryRun ?? false,
    cancelled: options.signal?.aborted ?? false,
    discovered: candidates.length,
    processed: results.length,
    nextCursor: candidates[results.length - 1]?.cursor ?? options.after ?? null,
    cleaned: results.filter((row) => row.ok && row.outcome === "CLEANED")
      .length,
    skipped: results.filter(
      (row) => row.outcome === "SKIPPED" || row.outcome === "ALREADY_CLEANED",
    ).length,
    retryableFailures: results.filter(
      (row) => !row.ok && row.outcome !== "SKIPPED" && row.retryable,
    ).length,
    permanentFailures: results.filter(
      (row) => !row.ok && row.outcome !== "SKIPPED" && !row.retryable,
    ).length,
    partial: results.filter((row) => row.outcome === "PARTIAL").length,
    deletedObjects: objects.filter(({ outcome }) => outcome === "DELETED")
      .length,
    absentObjects: objects.filter(({ outcome }) => outcome === "ALREADY_ABSENT")
      .length,
    durationMs: performance.now() - started,
    results,
  };
}
