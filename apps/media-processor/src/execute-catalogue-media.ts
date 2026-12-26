import type { PrismaClient } from "@townhawll/db/runtime-client";
import type { CatalogueR2Storage } from "@townhawll/storage/catalogue-r2";

import {
  activateSelectedCatalogueMedia,
  listRetainedMediaVersions,
  rollbackCatalogueMedia,
  type CatalogueMediaRollbackRequest,
} from "./activate-catalogue-media.js";
import { isCatalogueMediaProfile } from "./catalogue-media-request.js";
import {
  cleanupCatalogueMedia,
  runMediaCleanupBatch,
} from "./cleanup-catalogue-media.js";
import {
  listRecordArtworkCleanup,
  type MediaCleanupTarget,
} from "./media-cleanup-repository.js";
import {
  prepareCatalogueMedia,
  type CatalogueMediaRequest,
} from "./prepare-catalogue-media.js";
import { processingProfiles } from "./profiles.js";
import {
  reconcileCatalogueMedia,
  reconcileInterruptedCatalogueMedia,
} from "./reconcile-catalogue-media.js";

type ExecutionDb = Pick<PrismaClient, "$transaction" | "mediaAssetVersion">;
type Storage = Pick<
  CatalogueR2Storage,
  "inspectObject" | "deleteObject" | "uploadObject"
>;

export function createMediaExecutionServices(
  db: ExecutionDb,
  storage?: Storage,
) {
  return {
    async process(operationId: string, signal: AbortSignal) {
      const lookup = await db.mediaAssetVersion
        .findUnique({
          where: { id: operationId },
          select: {
            mediaAssetId: true,
            providerSourceUrl: true,
            processingProfile: true,
            processingVersion: true,
            selectionRevision: true,
            asset: {
              select: {
                titleId: true,
                seasonId: true,
                personId: true,
                purpose: true,
                visibility: true,
                currentVersionId: true,
              },
            },
          },
        })
        .then((version) => ({ version }))
        .catch(() => null);
      signal.throwIfAborted();
      if (!lookup)
        return {
          ok: false as const,
          operationId,
          failure: {
            stage: "database",
            code: "PERSISTENCE_FAILED",
            retryable: true,
          },
        };
      const { version } = lookup;
      if (!version)
        return {
          ok: false as const,
          operationId,
          failure: {
            stage: "database",
            code: "OPERATION_NOT_FOUND",
            retryable: false,
          },
        };
      const {
        asset,
        mediaAssetId,
        processingProfile,
        processingVersion,
        providerSourceUrl,
        selectionRevision,
      } = version;
      const ownerId = asset.titleId ?? asset.seasonId ?? asset.personId;
      const ownerType = asset.titleId
        ? "TITLE"
        : asset.seasonId
          ? "SEASON"
          : "PERSON";
      if (
        !ownerId ||
        !providerSourceUrl ||
        asset.visibility !== "PUBLIC" ||
        !isCatalogueMediaProfile(ownerType, asset.purpose, processingProfile) ||
        processingVersion !== processingProfiles[processingProfile].version
      )
        return {
          ok: false as const,
          operationId,
          mediaAssetId,
          failure: {
            stage: "validation",
            code: "OPERATION_NOT_ELIGIBLE",
            retryable: false,
          },
        };

      // The checks above establish the owner/purpose/profile combination.
      const request = {
        operationId,
        ownerType,
        ownerId,
        purpose: asset.purpose,
        sourceUrl: providerSourceUrl,
        profile: processingProfile,
        profileVersion: processingVersion,
        signal,
      } as CatalogueMediaRequest;
      const result = await prepareCatalogueMedia(
        db,
        request,
        storage,
        mediaAssetId,
      );
      if (!result.ok || selectionRevision === null) return result;
      signal.throwIfAborted();
      const activation = await activateSelectedCatalogueMedia(db, {
        mediaAssetId,
        mediaAssetVersionId: operationId,
        ownerId,
        ownerType,
        expectedCurrentVersionId: asset.currentVersionId,
        expectedLifecycleRevision: selectionRevision,
      });
      return activation.ok
        ? { ...result, activation: activation.outcome }
        : {
            ok: false as const,
            mediaAssetId,
            operationId,
            failure: {
              stage: "activation",
              code: activation.code,
              retryable: activation.retryable,
            },
          };
    },
    cleanup(
      options: { limit?: number; dryRun?: boolean },
      signal: AbortSignal,
    ) {
      return runMediaCleanupBatch(db, {
        ...options,
        signal,
        ...(storage && { storage }),
      });
    },
    inactiveArtwork(titleId: string) {
      return listRecordArtworkCleanup(db, titleId);
    },
    cleanupArtwork(
      target: MediaCleanupTarget & { titleId: string },
      signal: AbortSignal,
    ) {
      return cleanupCatalogueMedia(db, target, {
        signal,
        ...(storage && { storage }),
      });
    },
    history(target: Parameters<typeof listRetainedMediaVersions>[1]) {
      return listRetainedMediaVersions(db, target);
    },
    reconcileInterrupted(recoverProcessing: boolean, signal: AbortSignal) {
      return reconcileInterruptedCatalogueMedia(db, {
        recoverProcessing,
        signal,
        ...(storage && { storage }),
      });
    },
    rollback(target: CatalogueMediaRollbackRequest) {
      return rollbackCatalogueMedia(db, target, storage);
    },
    reconcile(
      target: { mediaAssetId: string; mediaAssetVersionId: string },
      signal: AbortSignal,
    ) {
      return reconcileCatalogueMedia(db, target, {
        signal,
        ...(storage && { storage }),
      });
    },
  };
}

export type MediaExecutionServices = ReturnType<
  typeof createMediaExecutionServices
>;
