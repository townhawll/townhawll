import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";
import { catalogueTitleId } from "./catalogue-edit-contracts.ts";
import { catalogueArtworkUrl } from "./catalogue-library.ts";
import { catalogueArtworkForTitle } from "./catalogue-media.ts";
import { EditorialDraftError } from "./editorial/contracts.ts";
import { invokeProcessor } from "./editorial/media.ts";

export const inactiveArtworkRequest = z.strictObject({
  action: z.literal("inactiveArtwork"),
});

export const cleanupArtworkRequest = z.strictObject({
  action: z.literal("cleanupArtwork"),
  assetId: catalogueTitleId,
  versionId: catalogueTitleId,
  confirmed: z.literal(true),
});

const inactiveArtworkSchema = z.object({
  maintenanceEnabled: z.boolean(),
  versions: z.array(
    z.object({
      assetId: catalogueTitleId,
      versionId: catalogueTitleId,
      purpose: z.enum(["POSTER", "HERO_ART", "PERSON_IMAGE"]),
      seasonNumber: z.int().nullable(),
      personName: z.string().nullable(),
      state: z.string(),
      expiresAt: z.iso.datetime().nullable(),
      createdAt: z.iso.datetime(),
      blocked: z.string().nullable(),
      knownBytes: z.string().regex(/^\d+$/).nullable(),
      previewKey: z.string().nullable(),
    }),
  ),
});

const cleanupResultSchema = z.object({
  ok: z.boolean(),
  outcome: z.enum([
    "CLEANED",
    "ALREADY_CLEANED",
    "SKIPPED",
    "FAILED",
    "PARTIAL",
  ]),
  code: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,63}$/)
    .optional(),
  retryable: z.boolean(),
});

export type CatalogueArtworkCleanupResult = z.infer<typeof cleanupResultSchema>;

export async function readInactiveCatalogueArtwork(
  staff: StaffContext,
  titleId: string,
  requestId: string,
) {
  requirePermission(staff.roles, PERMISSION.MEDIA_CLEANUP);
  const response = await invokeProcessor(
    "inactive-artwork",
    { titleId },
    requestId,
  );
  const inventory = inactiveArtworkSchema.safeParse(response.inactiveArtwork);
  if (!response.ok || !inventory.success)
    throw new EditorialDraftError("MEDIA_PROCESSOR_UNAVAILABLE");
  return {
    maintenanceEnabled: inventory.data.maintenanceEnabled,
    versions: inventory.data.versions.map(({ previewKey, ...version }) => ({
      ...version,
      previewUrl: catalogueArtworkUrl(previewKey ?? undefined),
    })),
  };
}

export type InactiveCatalogueArtwork = Awaited<
  ReturnType<typeof readInactiveCatalogueArtwork>
>;

export async function cleanupInactiveCatalogueArtwork(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  input: z.infer<typeof cleanupArtworkRequest>,
  requestId: string,
) {
  requirePermission(staff.roles, PERMISSION.MEDIA_CLEANUP);
  const version = await db.mediaAssetVersion.findFirst({
    where: {
      id: input.versionId,
      mediaAssetId: input.assetId,
      asset: catalogueArtworkForTitle(titleId),
    },
    select: { id: true },
  });
  if (!version) throw new EditorialDraftError("NOT_FOUND");
  const audit = {
    actorId: staff.userId,
    actorRoles: [...staff.roles],
    targetType: "mediaAssetVersion",
    targetId: input.versionId,
    requestId,
  };
  await appendAuditEvent(db, {
    ...audit,
    action: "catalogue.media.cleanup_requested",
    result: "SUCCESS",
    changes: {
      mediaCleanup: { titleId, assetId: input.assetId, outcome: "REQUESTED" },
    },
  });
  const response = await invokeProcessor(
    "cleanup-artwork",
    {
      titleId,
      mediaAssetId: input.assetId,
      mediaAssetVersionId: input.versionId,
    },
    requestId,
  ).catch(() => null);
  const receipt = cleanupResultSchema.safeParse(response);
  const result: CatalogueArtworkCleanupResult = receipt.success
    ? receipt.data
    : {
        ok: false,
        outcome: "FAILED",
        code: "MEDIA_PROCESSOR_UNAVAILABLE",
        retryable: true,
      };
  await appendAuditEvent(db, {
    ...audit,
    action: "catalogue.media.cleanup_finished",
    result: result.ok ? "SUCCESS" : "FAILURE",
    changes: {
      mediaCleanup: {
        titleId,
        assetId: input.assetId,
        outcome: result.outcome,
        code: result.code,
        retryable: result.retryable,
      },
    },
  });
  return result;
}
