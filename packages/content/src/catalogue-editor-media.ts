import type { MediaDispatchScheduler } from "./media-dispatch.ts";
import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";
import {
  cleanupArtworkRequest,
  cleanupInactiveCatalogueArtwork,
  inactiveArtworkRequest,
  readInactiveCatalogueArtwork,
} from "./catalogue-artwork-cleanup.ts";
import {
  discoverCatalogueArtwork,
  discoverCatalogueArtworkRequest,
  selectCatalogueArtworkRequest,
  selectCatalogueProviderArtwork,
} from "./catalogue-artwork-discovery.ts";
import { catalogueTitleId } from "./catalogue-edit-contracts.ts";
import {
  EditorialDraftError,
  readSavedEditorialDocument,
  replaceArtworkRequest,
  rollbackArtworkRequest,
} from "./editorial/contracts.ts";
import {
  manualArtworkRequest,
  processMissingCatalogueArtwork,
  readEditorialArtwork,
  readEditorialArtworkHistory,
  replaceCatalogueArtworkFromUrl,
  replaceEditorialArtwork,
  requestCatalogueArtworkRetry,
  rollbackEditorialArtwork,
} from "./editorial/media.ts";

export type { CatalogueArtworkDiscovery } from "./catalogue-artwork-discovery.ts";
export type {
  CatalogueArtworkCleanupResult,
  InactiveCatalogueArtwork,
} from "./catalogue-artwork-cleanup.ts";

export const catalogueMediaMutation = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("mediaStatus") }),
  z.strictObject({ action: z.literal("processMissingArtwork") }),
  z.strictObject({
    action: z.literal("mediaHistory"),
    assetId: catalogueTitleId,
  }),
  z.strictObject({
    action: z.literal("retryMedia"),
    operationId: z.uuid({ version: "v4" }),
  }),
  replaceArtworkRequest.omit({ id: true }),
  rollbackArtworkRequest.omit({ id: true }),
  manualArtworkRequest,
  discoverCatalogueArtworkRequest,
  selectCatalogueArtworkRequest,
  inactiveArtworkRequest,
  cleanupArtworkRequest,
]);

export async function executeCatalogueMediaAction(
  db: PrismaClient,
  staff: StaffContext,
  id: string,
  input: z.infer<typeof catalogueMediaMutation>,
  requestId: string,
  scheduleDispatch?: MediaDispatchScheduler,
) {
  const cleanup =
    input.action === "inactiveArtwork" || input.action === "cleanupArtwork";
  requirePermission(
    staff.roles,
    cleanup
      ? PERMISSION.MEDIA_CLEANUP
      : ["mediaStatus", "mediaHistory"].includes(input.action)
        ? PERMISSION.CONTENT_READ
        : PERMISSION.CONTENT_UPDATE,
  );
  const titleId = catalogueTitleId.parse(id);
  if (input.action === "discoverArtwork")
    return discoverCatalogueArtwork(db, staff, titleId, input);
  const title = await db.title.findFirst({
    where: { id: titleId, deletedAt: null },
    select: { editorialImport: { select: { data: true } } },
  });
  if (!title) throw new EditorialDraftError("NOT_FOUND");
  if (input.action === "inactiveArtwork")
    return readInactiveCatalogueArtwork(staff, titleId, requestId);
  if (input.action === "cleanupArtwork")
    return cleanupInactiveCatalogueArtwork(
      db,
      staff,
      titleId,
      input,
      requestId,
    );
  if (input.action === "mediaHistory")
    return readEditorialArtworkHistory(db, staff, id, input.assetId, requestId);
  let document = null;
  if (title.editorialImport) {
    try {
      document = readSavedEditorialDocument(title.editorialImport.data);
    } catch (error) {
      if (!(
        error instanceof EditorialDraftError && error.code === "UNAVAILABLE"
      ))
        throw error;
    }
  }
  switch (input.action) {
    case "selectProviderArtwork":
      await selectCatalogueProviderArtwork(
        db,
        staff,
        titleId,
        input,
        requestId,
        scheduleDispatch,
      );
      break;
    case "mediaStatus":
      break;
    case "processMissingArtwork": {
      const queued = document
        ? await processMissingCatalogueArtwork(
            db,
            staff,
            id,
            document,
            requestId,
            scheduleDispatch,
          )
        : 0;
      return {
        ...(await readEditorialArtwork(db, staff, id, document, true)),
        queuedMissingArtwork: queued,
      };
    }
    case "retryMedia":
      await requestCatalogueArtworkRetry(
        db,
        staff,
        id,
        input.operationId,
        requestId,
        scheduleDispatch,
      );
      break;
    case "replaceMedia":
      if (!document) throw new EditorialDraftError("INVALID_INPUT");
      await replaceEditorialArtwork(
        db,
        staff,
        id,
        document,
        { ...input, id },
        requestId,
        scheduleDispatch,
      );
      break;
    case "manualMedia":
      await replaceCatalogueArtworkFromUrl(
        db,
        staff,
        id,
        input,
        requestId,
        scheduleDispatch,
      );
      break;
    case "rollbackMedia":
      await rollbackEditorialArtwork(
        db,
        staff,
        id,
        { ...input, id },
        requestId,
      );
      break;
  }
  return readEditorialArtwork(db, staff, id, document, true);
}
