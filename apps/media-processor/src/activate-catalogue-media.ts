import type { Prisma } from "@townhawll/db/runtime-client";
import { createLogger } from "@townhawll/observability/logger";
import {
  catalogueObjectKey,
  CatalogueStorageError,
  getCatalogueR2Storage,
  type CatalogueR2Storage,
} from "@townhawll/storage/catalogue-r2";

import { databaseTime, type MediaDb } from "./catalogue-media-repository.js";
import {
  isCatalogueMediaIdentifier,
  isCatalogueMediaProfile,
  type CatalogueMediaRequest,
} from "./catalogue-media-request.js";
import {
  getMediaRetentionState,
  mediaRetentionDeadline,
} from "./media-retention.js";
import { processingProfiles } from "./profiles.js";

type Owner = Pick<CatalogueMediaRequest, "ownerType" | "ownerId">;
type AssetRequest = Owner & Readonly<{ mediaAssetId: string }>;
export type CatalogueMediaActivationRequest = AssetRequest &
  Readonly<{
    mediaAssetVersionId: string;
    /** Capture both expectations when selecting artwork and keep them unchanged on retries. */
    expectedCurrentVersionId: string | null;
    expectedLifecycleRevision: number;
  }>;
export type CatalogueMediaRollbackRequest = CatalogueMediaActivationRequest &
  Readonly<{ expectedCurrentVersionId: string }>;

type RejectionCode =
  | "INVALID_REQUEST"
  | "ASSET_NOT_FOUND"
  | "OWNER_MISMATCH"
  | "OWNER_UNAVAILABLE"
  | "VERSION_NOT_FOUND"
  | "VERSION_NOT_READY"
  | "VERSION_INCOMPLETE"
  | "VERSION_RETIRED"
  | "VERSION_SCHEDULED_FOR_DELETION"
  | "CURRENT_VERSION_CHANGED"
  | "SELECTION_SUPERSEDED"
  | "CURRENT_VERSION_INCONSISTENT"
  | "ACTIVATION_DB_FAILED"
  | "ROLLBACK_DB_FAILED"
  | "VERSION_NOT_RETAINED"
  | "RETENTION_EXPIRED"
  | "RETAINED_OBJECT_MISSING"
  | "RETAINED_OBJECT_INVALID"
  | "STORAGE_VERIFICATION_FAILED"
  | "ROLLBACK_TARGET_CHANGED";

export type CatalogueMediaActivationResult = CatalogueMediaActivationRequest &
  (
    | {
        ok: true;
        outcome: "ACTIVATED" | "REPLACED" | "ALREADY_ACTIVE" | "ROLLED_BACK";
        currentVersionId: string;
        previousVersionId: string | null;
        lifecycleRevision: number;
        activatedAt: Date;
        operationAt: Date | null;
        previousVersionDeleteAfter: Date | null;
      }
    | {
        ok: false;
        outcome: "REJECTED" | "CONFLICT" | "FAILED";
        code: RejectionCode;
        retryable: boolean;
        currentVersionId?: string | null;
        targetRetainedUntil?: Date;
      }
  );

const ownerFields = {
  titleId: true,
  seasonId: true,
  personId: true,
  currentVersionId: true,
  visibility: true,
  lifecycleRevision: true,
  purpose: true,
  title: { select: { deletedAt: true } },
  season: { select: { series: { select: { deletedAt: true } } } },
} satisfies Prisma.MediaAssetSelect;
type Asset = Prisma.MediaAssetGetPayload<{ select: typeof ownerFields }>;
const variantFields = {
  id: true,
  type: true,
  objectKey: true,
  byteSize: true,
  mimeType: true,
  contentHash: true,
  width: true,
  height: true,
} satisfies Prisma.MediaVariantSelect;
const includeVariants = {
  variants: { select: variantFields, orderBy: { type: "asc" } },
} as const;
type Version = Prisma.MediaAssetVersionGetPayload<{
  include: typeof includeVariants;
}>;
type Tx = Prisma.TransactionClient;

function validAssetRequest({ ownerType, ownerId, mediaAssetId }: AssetRequest) {
  return (
    ["TITLE", "SEASON", "PERSON"].includes(ownerType) &&
    [ownerId, mediaAssetId].every(isCatalogueMediaIdentifier)
  );
}

function ownerRejection(asset: Asset, { ownerType, ownerId }: Owner) {
  const actualOwnerId =
    ownerType === "TITLE"
      ? asset.titleId
      : ownerType === "SEASON"
        ? asset.seasonId
        : asset.personId;
  if (ownerId !== actualOwnerId) return "OWNER_MISMATCH";
  if (asset.visibility !== "PUBLIC") return "OWNER_UNAVAILABLE";
  if (asset.title?.deletedAt || asset.season?.series.deletedAt)
    return "OWNER_UNAVAILABLE";
  return null;
}

function reject(
  request: CatalogueMediaActivationRequest,
  code: RejectionCode,
  details: {
    currentVersionId?: string | null;
    targetRetainedUntil?: Date;
    retryable?: boolean;
  } = {},
) {
  const {
    retryable = code === "ACTIVATION_DB_FAILED" ||
      code === "ROLLBACK_DB_FAILED",
    ...state
  } = details;
  const outcome =
    code === "CURRENT_VERSION_CHANGED" ||
    code === "SELECTION_SUPERSEDED" ||
    code === "VERSION_RETIRED" ||
    code === "ROLLBACK_TARGET_CHANGED"
      ? "CONFLICT"
      : retryable
        ? "FAILED"
        : "REJECTED";
  return {
    ...request,
    ...state,
    ok: false,
    outcome,
    code,
    retryable,
  } satisfies CatalogueMediaActivationResult;
}

function completeVersion(asset: Asset, input: AssetRequest, version: Version) {
  const profile = version.processingProfile;
  if (
    !isCatalogueMediaProfile(input.ownerType, asset.purpose, profile) ||
    version.processingVersion !== processingProfiles[profile].version ||
    !version.providerSourceUrl ||
    version.sourceByteSize === null ||
    version.sourceByteSize <= 0n ||
    version.claimToken !== null ||
    version.claimExpiresAt !== null ||
    version.failureStage !== null ||
    version.failureMessage !== null ||
    version.failureRetryable !== null
  )
    return false;

  const required = processingProfiles[profile].variants;
  const identity = { ...input, mediaAssetVersionId: version.id };
  return (
    version.variants.length === required.length &&
    required.every((definition) =>
      version.variants.some(
        (variant) =>
          variant.type === definition.type &&
          variant.objectKey ===
            catalogueObjectKey(identity, definition.type, definition.format) &&
          variant.mimeType === `image/${definition.format}` &&
          variant.byteSize > 0n &&
          variant.width > 0 &&
          variant.width <= definition.maxWidth &&
          variant.height > 0 &&
          variant.height <= definition.maxHeight &&
          variant.contentHash !== null &&
          /^[a-f0-9]{64}$/.test(variant.contentHash),
      ),
    )
  );
}

class CurrentVersionInconsistent extends Error {}
class RollbackRetentionExpired extends Error {
  readonly expiresAt: Date;
  constructor(expiresAt: Date) {
    super("Retention expired before the rollback completed.");
    this.expiresAt = expiresAt;
  }
}

async function readLifecycleTarget(
  tx: Tx,
  request: CatalogueMediaActivationRequest,
  operation: "activation" | "rollback",
  requireSelection = false,
) {
  const { mediaAssetId, mediaAssetVersionId } = request;
  const resolved = (result: CatalogueMediaActivationResult) => ({
    kind: "resolved" as const,
    result,
  });
  // All lifecycle writers, including future cleanup claims, take this lock first.
  const assetLock = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM media_assets WHERE id = ${mediaAssetId} FOR UPDATE`;
  if (!assetLock.length) return resolved(reject(request, "ASSET_NOT_FOUND"));
  const asset = await tx.mediaAsset.findUniqueOrThrow({
    where: { id: mediaAssetId },
    select: ownerFields,
  });
  const invalidOwner = ownerRejection(asset, request);
  if (invalidOwner) return resolved(reject(request, invalidOwner));
  const currentVersionId = asset.currentVersionId;
  const details = { currentVersionId };

  const versionLock = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM media_asset_versions WHERE id = ${mediaAssetVersionId}
      AND media_asset_id = ${mediaAssetId} FOR UPDATE`;
  if (!versionLock.length)
    return resolved(reject(request, "VERSION_NOT_FOUND", details));
  await tx.$queryRaw`SELECT id FROM media_variants WHERE version_id = ${mediaAssetVersionId} FOR SHARE`;
  const version = await tx.mediaAssetVersion.findUniqueOrThrow({
    where: { id: mediaAssetVersionId },
    include: includeVariants,
  });
  if (
    requireSelection &&
    (asset.visibility !== "PUBLIC" ||
      version.selectionRevision !== request.expectedLifecycleRevision)
  )
    return resolved(reject(request, "SELECTION_SUPERSEDED", details));
  if (version.status !== "READY")
    return resolved(reject(request, "VERSION_NOT_READY", details));
  if (currentVersionId === version.id) {
    if (!version.activatedAt || version.replacedAt !== null)
      return resolved(reject(request, "CURRENT_VERSION_INCONSISTENT", details));
    return resolved({
      ...request,
      ok: true,
      outcome: "ALREADY_ACTIVE",
      currentVersionId,
      previousVersionId: null,
      lifecycleRevision: asset.lifecycleRevision,
      activatedAt: version.activatedAt,
      operationAt: null,
      previousVersionDeleteAfter: null,
    });
  }
  if (operation === "activation" && (version.replacedAt || version.activatedAt))
    return resolved(reject(request, "VERSION_RETIRED", details));
  if (
    currentVersionId !== request.expectedCurrentVersionId ||
    asset.lifecycleRevision !== request.expectedLifecycleRevision
  )
    return resolved(reject(request, "CURRENT_VERSION_CHANGED", details));
  if (operation === "activation" && version.deleteAfter !== null)
    return resolved(reject(request, "VERSION_SCHEDULED_FOR_DELETION", details));
  if (!completeVersion(asset, request, version))
    return resolved(reject(request, "VERSION_INCOMPLETE", details));

  const now = await databaseTime(tx);
  const retention = getMediaRetentionState(currentVersionId, version, now);
  if (operation === "rollback" && !retention.canRollback)
    return resolved(
      retention.state === "EXPIRED"
        ? reject(request, "RETENTION_EXPIRED", {
            ...details,
            targetRetainedUntil: retention.expiresAt,
          })
        : reject(request, "VERSION_NOT_RETAINED", details),
    );
  return { kind: "eligible" as const, asset, version, now, retention };
}

async function switchCurrentVersion(
  tx: Tx,
  request: CatalogueMediaActivationRequest,
  target: Extract<
    Awaited<ReturnType<typeof readLifecycleTarget>>,
    { kind: "eligible" }
  >,
  operation: "activation" | "rollback",
): Promise<CatalogueMediaActivationResult> {
  const { version, asset, now } = target;
  const current = asset.currentVersionId;
  const activatedAt = version.activatedAt ?? now;
  const deleteAfter = current === null ? null : mediaRetentionDeadline(now);
  await tx.mediaAsset.update({
    where: { id: request.mediaAssetId },
    data: { currentVersionId: version.id, lifecycleRevision: { increment: 1 } },
  });
  await tx.mediaAssetVersion.update({
    where: { id: version.id },
    data: {
      activatedAt,
      replacedAt: null,
      deleteAfter: null,
      dispatchAfter: null,
    },
  });
  if (operation === "rollback")
    await tx.mediaAssetVersion.updateMany({
      where: {
        mediaAssetId: request.mediaAssetId,
        selectionRevision: { not: null },
      },
      data: { selectionRevision: null, dispatchAfter: null },
    });
  if (current !== null) {
    const previous = await tx.mediaAssetVersion.updateMany({
      where: {
        id: current,
        mediaAssetId: request.mediaAssetId,
        status: "READY",
        activatedAt: { not: null },
        replacedAt: null,
      },
      data: { replacedAt: now, deleteAfter },
    });
    if (previous.count !== 1) throw new CurrentVersionInconsistent();
  }
  if (
    operation === "rollback" &&
    target.retention.canRollback &&
    (await databaseTime(tx)).getTime() >= target.retention.expiresAt.getTime()
  )
    throw new RollbackRetentionExpired(target.retention.expiresAt);
  return {
    ...request,
    ok: true,
    outcome:
      operation === "rollback"
        ? "ROLLED_BACK"
        : current === null
          ? "ACTIVATED"
          : "REPLACED",
    currentVersionId: version.id,
    previousVersionId: current,
    lifecycleRevision: asset.lifecycleRevision + 1,
    activatedAt,
    operationAt: now,
    previousVersionDeleteAfter: deleteAfter,
  };
}

type Inspection = Pick<CatalogueR2Storage, "inspectObject">;

async function verifyRetainedObjects(version: Version, storage?: Inspection) {
  try {
    const client = storage ?? getCatalogueR2Storage();
    for (const variant of version.variants) {
      const head = await client.inspectObject(variant.objectKey);
      if (!head)
        return { code: "RETAINED_OBJECT_MISSING", retryable: false } as const;
      if (
        head.byteSize === undefined ||
        !Number.isSafeInteger(head.byteSize) ||
        BigInt(head.byteSize) !== variant.byteSize ||
        head.mimeType !== variant.mimeType ||
        head.contentHash !== variant.contentHash
      )
        return { code: "RETAINED_OBJECT_INVALID", retryable: false } as const;
    }
    return null;
  } catch (error) {
    return {
      code: "STORAGE_VERIFICATION_FAILED",
      retryable:
        error instanceof CatalogueStorageError ? error.retryable : true,
    } as const;
  }
}

function storageSnapshot(version: Version) {
  return JSON.stringify(
    version.variants.map(({ byteSize, ...variant }) => ({
      ...variant,
      byteSize: byteSize.toString(),
    })),
  );
}

let logger: ReturnType<typeof createLogger> | undefined;

async function runLifecycleOperation(
  db: MediaDb,
  input: CatalogueMediaActivationRequest,
  operation: "activation" | "rollback",
  storage?: Inspection,
  requireSelection = false,
): Promise<CatalogueMediaActivationResult> {
  const startedAt = performance.now();
  const {
    mediaAssetId,
    mediaAssetVersionId,
    ownerId,
    ownerType,
    expectedCurrentVersionId,
    expectedLifecycleRevision,
  } = input;
  const request = {
    mediaAssetId,
    mediaAssetVersionId,
    ownerId,
    ownerType,
    expectedCurrentVersionId,
    expectedLifecycleRevision,
  };
  if (
    !validAssetRequest(request) ||
    !isCatalogueMediaIdentifier(mediaAssetVersionId) ||
    !Number.isSafeInteger(expectedLifecycleRevision) ||
    expectedLifecycleRevision < 0 ||
    (expectedCurrentVersionId === null
      ? operation === "rollback"
      : !isCatalogueMediaIdentifier(expectedCurrentVersionId))
  )
    return reject(request, "INVALID_REQUEST");

  const transaction = <T>(run: (tx: Tx) => Promise<T>) =>
    db.$transaction(run, { isolationLevel: "ReadCommitted" });
  let retainedUntil: Date | null = null;
  let result: CatalogueMediaActivationResult;
  try {
    if (operation === "activation") {
      result = await transaction(async (tx) => {
        const target = await readLifecycleTarget(
          tx,
          request,
          operation,
          requireSelection,
        );
        return target.kind === "resolved"
          ? target.result
          : switchCurrentVersion(tx, request, target, operation);
      });
    } else {
      const candidate = await transaction((tx) =>
        readLifecycleTarget(tx, request, operation),
      );
      if (candidate.kind === "resolved") result = candidate.result;
      else {
        retainedUntil = candidate.retention.expiresAt;
        const storageFailure = await verifyRetainedObjects(
          candidate.version,
          storage,
        );
        result = storageFailure
          ? reject(request, storageFailure.code, {
              retryable: storageFailure.retryable,
            })
          : await transaction(async (tx) => {
              const target = await readLifecycleTarget(tx, request, operation);
              if (target.kind === "resolved") return target.result;
              if (
                storageSnapshot(candidate.version) !==
                storageSnapshot(target.version)
              )
                return reject(request, "ROLLBACK_TARGET_CHANGED", {
                  currentVersionId: target.asset.currentVersionId,
                });
              return switchCurrentVersion(tx, request, target, operation);
            });
      }
    }
  } catch (error) {
    result =
      error instanceof RollbackRetentionExpired
        ? reject(request, "RETENTION_EXPIRED", {
            targetRetainedUntil: error.expiresAt,
          })
        : reject(
            request,
            error instanceof CurrentVersionInconsistent
              ? "CURRENT_VERSION_INCONSISTENT"
              : operation === "rollback"
                ? "ROLLBACK_DB_FAILED"
                : "ACTIVATION_DB_FAILED",
          );
  }
  logger ??= createLogger("media-processor", process.stderr);
  const context = {
    event: `catalogue_media.${operation}`,
    targetRetainedUntil: retainedUntil,
    ...result,
    durationMs: performance.now() - startedAt,
  };
  if (result.ok)
    logger.info(context, "Catalogue media lifecycle operation completed");
  else logger.warn(context, "Catalogue media lifecycle operation declined");
  return result;
}

/** Trusted server-side operation. Callers authorize the actor before invoking it. */
export function activateCatalogueMedia(
  db: MediaDb,
  request: CatalogueMediaActivationRequest,
) {
  return runLifecycleOperation(db, request, "activation");
}

export function activateSelectedCatalogueMedia(
  db: MediaDb,
  request: CatalogueMediaActivationRequest,
) {
  return runLifecycleOperation(db, request, "activation", undefined, true);
}

/** Restore a retained version only after checking its existing objects. */
export function rollbackCatalogueMedia(
  db: MediaDb,
  request: CatalogueMediaRollbackRequest,
  storage?: Inspection,
) {
  return runLifecycleOperation(db, request, "rollback", storage);
}

/** Lists database eligibility. The rollback operation checks storage availability separately. */
export function listRetainedMediaVersions(db: MediaDb, request: AssetRequest) {
  return db.$transaction(
    async (tx) => {
      if (!validAssetRequest(request))
        return { ok: false, code: "INVALID_REQUEST" } as const;
      const asset = await tx.mediaAsset.findUnique({
        where: { id: request.mediaAssetId },
        select: ownerFields,
      });
      if (!asset) return { ok: false, code: "ASSET_NOT_FOUND" } as const;
      const invalidOwner = ownerRejection(asset, request);
      if (invalidOwner) return { ok: false, code: invalidOwner } as const;
      const versions = await tx.mediaAssetVersion.findMany({
        where: {
          mediaAssetId: request.mediaAssetId,
          replacedAt: { not: null },
        },
        orderBy: [{ replacedAt: "desc" }, { id: "asc" }],
        include: includeVariants,
      });
      const now = await databaseTime(tx);
      return {
        ok: true,
        mediaAssetId: request.mediaAssetId,
        currentVersionId: asset.currentVersionId,
        lifecycleRevision: asset.lifecycleRevision,
        versions: versions.map((version) => {
          const retention = getMediaRetentionState(
            asset.currentVersionId,
            version,
            now,
          );
          const canRollback =
            retention.canRollback && completeVersion(asset, request, version);
          return {
            id: version.id,
            activatedAt: version.activatedAt,
            replacedAt: version.replacedAt,
            ...retention,
            canRollback,
            unavailableReason: canRollback
              ? null
              : retention.canRollback
                ? "VERSION_INCOMPLETE"
                : retention.state,
            remainingMs: retention.expiresAt
              ? Math.max(0, retention.expiresAt.getTime() - now.getTime())
              : null,
            variants: version.variants.map(({ byteSize, ...variant }) => ({
              ...variant,
              byteSize: Number(byteSize),
            })),
          };
        }),
      } as const;
    },
    { isolationLevel: "RepeatableRead" },
  );
}
