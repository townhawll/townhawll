import { createLogger } from "@townhawll/observability/logger";
import { catalogueObjectKey } from "@townhawll/storage/catalogue-r2";

import {
  type CatalogueMediaRequest,
  validateCatalogueMediaRequest,
} from "./catalogue-media-request.js";
import {
  finalizeMediaVersion,
  MediaPersistenceError,
  reserveAndClaimMediaVersion,
  type MediaDb,
  type MediaFailure,
  type VariantMetadata,
} from "./catalogue-media-repository.js";
import { processAndStoreImageFromUrl } from "./store-source.js";

export type { CatalogueMediaRequest } from "./catalogue-media-request.js";

type Version = Awaited<ReturnType<typeof finalizeMediaVersion>>;
type Execution = Awaited<ReturnType<typeof processAndStoreImageFromUrl>>;

function snapshot(version: Version) {
  const variants = version.variants.map(
    ({
      id,
      type,
      objectKey,
      width,
      height,
      mimeType,
      byteSize,
      contentHash,
    }) => ({
      id,
      type,
      objectKey,
      width,
      height,
      mimeType,
      byteSize: Number(byteSize),
      contentHash,
    }),
  );
  return {
    mediaAssetId: version.mediaAssetId,
    mediaAssetVersionId: version.id,
    versionStatus: version.status,
    sourceByteSize:
      version.sourceByteSize === null ? null : Number(version.sourceByteSize),
    totalOutputByteSize: variants.reduce(
      (sum, variant) => sum + variant.byteSize,
      0,
    ),
    variants,
  };
}

type ResultContext = Pick<
  CatalogueMediaRequest,
  | "ownerType"
  | "ownerId"
  | "purpose"
  | "operationId"
  | "profile"
  | "profileVersion"
> & {
  durationMs: number;
  execution?: Execution;
};
type FailureResult = ResultContext &
  Partial<ReturnType<typeof snapshot>> & { ok: false; failure: MediaFailure };
export type CatalogueMediaPreparationResult =
  | (ResultContext &
      ReturnType<typeof snapshot> & { ok: true; reused: boolean })
  | FailureResult;

function databaseFailure(error: unknown): MediaFailure {
  if (error instanceof MediaPersistenceError)
    return {
      stage: "database",
      code: error.code,
      retryable: error.code === "CLAIM_LOST",
    };
  return { stage: "database", code: "PERSISTENCE_FAILED", retryable: true };
}

let logger: ReturnType<typeof createLogger> | undefined;

export async function prepareCatalogueMedia(
  db: MediaDb,
  request: CatalogueMediaRequest,
  storage?: Parameters<typeof processAndStoreImageFromUrl>[1],
  existingAssetId?: string,
): Promise<CatalogueMediaPreparationResult> {
  const started = performance.now();
  const {
    ownerId,
    ownerType,
    purpose,
    profile,
    profileVersion,
    operationId,
    signal,
    sourceUrl,
  } = request;
  const base = {
    ownerId,
    ownerType,
    purpose,
    profile,
    profileVersion,
    operationId,
  };
  const context = () => ({ ...base, durationMs: performance.now() - started });
  const source = validateCatalogueMediaRequest(request);
  if (!source.ok)
    return {
      ...context(),
      ok: false,
      failure: { stage: "request", code: source.code, retryable: false },
    };
  logger ??= createLogger("media-processor", process.stderr);

  function failed(
    failure: MediaFailure,
    state?: Partial<ReturnType<typeof snapshot>>,
    execution?: Execution,
  ): FailureResult {
    const details = context();
    logger?.warn(
      {
        event: "catalogue_media.prepare_failed",
        ...details,
        ...failure,
        mediaAssetId: state?.mediaAssetId,
        mediaAssetVersionId: state?.mediaAssetVersionId,
        status: state?.versionStatus,
        persistedVariantCount: state?.variants?.length,
      },
      "Catalogue media preparation failed",
    );
    return {
      ...details,
      ...state,
      ...(execution && { execution }),
      ok: false,
      failure,
    };
  }

  let reservation: Awaited<ReturnType<typeof reserveAndClaimMediaVersion>>;
  try {
    reservation = await reserveAndClaimMediaVersion(
      db,
      request,
      source,
      existingAssetId,
    );
  } catch (error) {
    return failed(databaseFailure(error));
  }

  const { version, token } = reservation;
  if (!token) {
    if (version.status === "DELETING" || version.status === "DELETED")
      return failed(
        {
          stage: "database",
          code: "VERSION_REMOVED_FROM_PROCESSING",
          retryable: false,
        },
        snapshot(version),
      );
    if (version.failureStage === "storage-integrity")
      return failed(
        {
          stage: "storage-integrity",
          code: version.failureMessage ?? "MEDIA_INTEGRITY_FAILED",
          retryable: false,
        },
        snapshot(version),
      );
    if (version.status === "READY")
      return { ...context(), ...snapshot(version), ok: true, reused: true };
    return failed(
      version.status === "FAILED"
        ? {
            stage: version.failureStage ?? "database",
            code: version.failureMessage ?? "PROCESSING_FAILED",
            retryable: false,
          }
        : {
            stage: "database",
            code: "PROCESSING_IN_PROGRESS",
            retryable: true,
          },
      snapshot(version),
    );
  }

  const identity = {
    ownerId,
    ownerType,
    mediaAssetId: version.mediaAssetId,
    mediaAssetVersionId: version.id,
  };
  const finish = { id: version.id, token, profile };
  let execution: Execution | undefined;
  let failure: MediaFailure | undefined;
  try {
    execution = await processAndStoreImageFromUrl(
      {
        profile,
        profileVersion,
        sourceUrl,
        ...(signal && { signal }),
        identity,
      },
      storage,
    );
    if (!execution.ok) failure = execution.failure;
  } catch {
    failure = {
      stage: "execution",
      code: "PROCESSING_INTERRUPTED",
      retryable: true,
    };
  }
  const receipts =
    execution && "storedVariants" in execution ? execution.storedVariants : [];
  const cleanupBlocked =
    failure?.code === "PROCESSING_INTERRUPTED" ||
    (execution &&
      "failedVariants" in execution &&
      execution.failedVariants.some(
        (variant) =>
          variant.code === "CONTENT_CONFLICT" ||
          (variant.code === "VERIFY_FAILED" && !variant.retryable) ||
          (variant.stage === "upload" &&
            (variant.retryable || variant.code === "CANCELLED")),
      ));
  try {
    const variants: VariantMetadata[] = receipts.map(
      ({
        type,
        format,
        objectKey,
        width,
        height,
        byteSize,
        mimeType,
        contentHash,
      }) => {
        if (
          objectKey !== catalogueObjectKey(identity, type, format) ||
          mimeType !== "image/webp" ||
          ![width, height, byteSize].every(
            (value) => Number.isSafeInteger(value) && value > 0,
          ) ||
          !/^[a-f0-9]{64}$/.test(contentHash)
        )
          throw new MediaPersistenceError("VARIANT_CONFLICT");
        return {
          type,
          objectKey,
          width,
          height,
          byteSize,
          mimeType,
          contentHash,
        };
      },
    );
    const updated = await finalizeMediaVersion(db, {
      ...finish,
      variants,
      ...(cleanupBlocked && { cleanupBlocked }),
      ...(failure && { failure }),
      ...(execution &&
        "source" in execution &&
        execution.source && {
          sourceByteSize: execution.source.byteSize,
          sourceDimensions: execution.source,
        }),
    });
    if (failure) return failed(failure, snapshot(updated), execution);
    const state = snapshot(updated);
    const details = context();
    logger.info(
      {
        event: "catalogue_media.prepared",
        ...details,
        status: updated.status,
        mediaAssetId: state.mediaAssetId,
        mediaAssetVersionId: state.mediaAssetVersionId,
        requiredVariantCount: variants.length,
        storedVariantCount: state.variants.length,
        storageAttempts: receipts.reduce(
          (count, receipt) => count + receipt.attempts,
          0,
        ),
      },
      "Catalogue media prepared",
    );
    return {
      ...details,
      ...state,
      ...(execution && { execution }),
      ok: true,
      reused: false,
    };
  } catch (error) {
    const persistenceFailure = databaseFailure(error);
    if (persistenceFailure.code !== "CLAIM_LOST") {
      try {
        const updated = await finalizeMediaVersion(db, {
          ...finish,
          variants: [],
          failure: persistenceFailure,
          ...((cleanupBlocked ||
            persistenceFailure.code === "VARIANT_CONFLICT") && {
            cleanupBlocked: true,
          }),
        });
        return failed(persistenceFailure, snapshot(updated), execution);
      } catch {
        // The original write could have committed, or the database could still
        // be unavailable. A retry reads the durable status or reclaims the lease.
      }
    }
    // The database state is unknown here. Only report the reserved identity.
    return failed(
      persistenceFailure,
      { mediaAssetId: version.mediaAssetId, mediaAssetVersionId: version.id },
      execution,
    );
  }
}
