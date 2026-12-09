import { createLogger } from "@townhawll/observability/logger";
import {
  catalogueObjectKey,
  CatalogueStorageError,
  getCatalogueR2Storage,
  type CatalogueMediaIdentity,
  type CatalogueR2Storage,
  type CatalogueUploadReceipt,
} from "@townhawll/storage/catalogue-r2";

import type { ProcessedVariant, ProcessingResult } from "./contracts.js";
import {
  processImageFromUrl,
  type ProcessSourceInput,
} from "./process-source.js";
import { processingProfiles } from "./profiles.js";

type Image = Extract<ProcessingResult, { ok: true }>;
type UploadStorage = Pick<CatalogueR2Storage, "uploadObject">;
type StoredVariant = Omit<ProcessedVariant, "bytes"> & CatalogueUploadReceipt;
type StorageFailure = Pick<
  CatalogueStorageError,
  "stage" | "code" | "retryable" | "status" | "attempts"
>;
let logger: ReturnType<typeof createLogger> | undefined;

export async function storeProcessedImage(
  input: {
    identity: CatalogueMediaIdentity;
    image: Image;
    signal?: AbortSignal;
  },
  storageOverride?: UploadStorage,
) {
  const started = performance.now();
  const { identity, image, signal } = input;
  const { profile } = image.variants[0];
  const definition = processingProfiles[profile];
  const profileMatchesOwner =
    profile === "poster"
      ? identity.ownerType === "TITLE" || identity.ownerType === "SEASON"
      : identity.ownerType === (profile === "hero" ? "TITLE" : "PERSON");
  const result = {
    source: image.source,
    totalOutputByteSize: image.totalOutputByteSize,
    requiredVariantCount: image.requiredVariantCount,
    processingDurationMs: image.durationMs,
    storedVariants: [] as StoredVariant[],
    failedVariants: [] as (StorageFailure & {
      variant: ProcessedVariant["type"];
      objectKey: string;
    })[],
  };
  const timings = () => ({
    ...result,
    storageDurationMs: performance.now() - started,
  });
  if (
    !profileMatchesOwner ||
    image.variants.length !== definition.variants.length ||
    image.requiredVariantCount !== definition.variants.length ||
    !definition.variants.every((required) =>
      image.variants.some(
        (variant) =>
          variant.type === required.type &&
          variant.profile === profile &&
          variant.profileVersion === definition.version &&
          variant.format === required.format,
      ),
    )
  )
    return {
      ...timings(),
      ok: false as const,
      failure: {
        stage: "storage" as const,
        code: "INVALID_VARIANTS" as const,
        retryable: false,
      },
    };

  let keys: string[];
  try {
    keys = image.variants.map((variant) =>
      catalogueObjectKey(identity, variant.type, variant.format),
    );
  } catch {
    return {
      ...timings(),
      ok: false as const,
      failure: {
        stage: "storage" as const,
        code: "INVALID_KEY" as const,
        retryable: false,
      },
    };
  }

  logger ??= createLogger("media-processor", process.stderr);
  for (const [index, variant] of image.variants.entries()) {
    const { bytes, ...metadata } = variant;
    const objectKey = keys[index]!;
    const context = {
      mediaAssetId: identity.mediaAssetId,
      mediaAssetVersionId: identity.mediaAssetVersionId,
      variant: variant.type,
      objectKey,
      byteSize: variant.byteSize,
    };
    const uploadStarted = performance.now();
    try {
      const storage = storageOverride ?? getCatalogueR2Storage();
      const receipt = await storage.uploadObject(
        {
          key: objectKey,
          bytes,
          byteSize: variant.byteSize,
          mimeType: variant.mimeType,
          contentHash: variant.contentHash,
        },
        signal,
      );
      result.storedVariants.push({ ...metadata, ...receipt });
      const { attempts, disposition, durationMs, verification } = receipt;
      logger.info(
        {
          event: "catalogue_media.stored",
          ...context,
          attempts,
          disposition,
          durationMs,
          verification,
        },
        "Verified catalogue media variant",
      );
    } catch (error) {
      if (!(error instanceof CatalogueStorageError)) throw error;
      const { stage, code, retryable, attempts, status } = error;
      result.failedVariants.push({
        ...context,
        stage,
        code,
        retryable,
        attempts,
        ...(status !== undefined && { status }),
      });
      logger.warn(
        {
          event: "catalogue_media.storage_failed",
          ...context,
          stage,
          code,
          status,
          retryable,
          attempts,
          durationMs: performance.now() - uploadStarted,
        },
        "Catalogue media storage failed",
      );
    }
  }
  if (result.failedVariants.length) {
    return {
      ...timings(),
      ok: false as const,
      failure: {
        stage: "storage" as const,
        code: result.storedVariants.length
          ? ("PARTIAL_UPLOAD" as const)
          : result.failedVariants[0]!.code,
        retryable: result.failedVariants.every((failure) => failure.retryable),
      },
    };
  }
  return { ...timings(), ok: true as const };
}

export async function processAndStoreImageFromUrl(
  input: ProcessSourceInput & { identity: CatalogueMediaIdentity },
  storageOverride?: UploadStorage,
) {
  const { identity, ...source } = input;
  const image = await processImageFromUrl(source);
  if (!image.ok) return image;
  const { download } = image;
  const result = await storeProcessedImage(
    { identity, image, ...(input.signal && { signal: input.signal }) },
    storageOverride,
  );
  return { ...result, download };
}
