import { appendAuditEvent } from "@townhawll/audit/server";
import { hasPermission, PERMISSION } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import {
  mediaProcessorWorkerSchema,
  mediaSwitchEnabled,
} from "@townhawll/config/queue-env";
import type { PrismaClient } from "@townhawll/db/runtime-client";
import {
  providerIdentityKey,
  providerMappingKey,
} from "@townhawll/integrations/identity";
import { catalogueImageProvider } from "@townhawll/integrations/media-source";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import { getCatalogueR2Storage } from "@townhawll/storage/catalogue-r2";
import { z } from "zod";
import {
  catalogueArtworkForTitle,
  readCatalogueArtwork,
  reserveSelectedArtwork,
} from "../catalogue-media.ts";
import {
  EditorialDraftError,
  type EditorialDocument,
  type replaceArtworkRequest,
  type rollbackArtworkRequest,
} from "./contracts.ts";
import { editorialMediaOptions, materializeEditorial } from "./document.ts";

type ReplaceRequest = z.infer<typeof replaceArtworkRequest>;
type RollbackRequest = z.infer<typeof rollbackArtworkRequest>;

function approvedOptions(document: EditorialDocument) {
  return editorialMediaOptions(materializeEditorial(document)).filter(
    ({ eligible, image }) => {
      const url = image.sourceUrl && URL.parse(image.sourceUrl);
      return eligible && url && !url.hash && catalogueImageProvider(url);
    },
  );
}

function canManageArtwork(staff: StaffContext, person: boolean) {
  return (
    hasPermission(staff.roles, PERMISSION.CONTENT_UPDATE) &&
    (!person || hasPermission(staff.roles, PERMISSION.CONTENT_OVERRIDE))
  );
}

function publicArtworkUrl(key?: string) {
  if (!key) return null;
  try {
    return getCatalogueR2Storage().getPublicUrl(key);
  } catch {
    return null;
  }
}

function sourcePreview(sourceUrl: string | null) {
  const url = sourceUrl && URL.parse(sourceUrl);
  return url && !url.hash && catalogueImageProvider(url) ? url.href : null;
}

function selectedPreview(
  sourceUrl: string | null,
  options: ReturnType<typeof approvedOptions>,
) {
  const option = options.find(({ image }) => image.sourceUrl === sourceUrl);
  return option
    ? providerPreviewImageUrl(option.image)
    : sourcePreview(sourceUrl);
}

export async function readEditorialArtwork(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  document: EditorialDocument,
) {
  const { posterReady, items } = await readCatalogueArtwork(db, titleId);
  const options = approvedOptions(document);
  function choices(purpose: string, ownerReferences: string[] | null) {
    return options
      .filter(
        ({ purpose: type, image }) =>
          type === purpose &&
          (ownerReferences
            ? ownerReferences.includes(
                providerIdentityKey(image.owner.identity),
              )
            : image.owner.kind === "TITLE"),
      )
      .map(({ key, image }) => ({
        key,
        previewUrl: providerPreviewImageUrl(image),
        provider: image.provenance.identity.provider,
        width: image.width,
        height: image.height,
      }));
  }
  return {
    posterReady,
    items: items.map(
      ({ sourceUrl, activeVersion, ownerReferences, ...item }) => {
        const manage = canManageArtwork(staff, item.purpose === "PERSON_IMAGE");
        const {
          variants = [],
          providerSourceUrl,
          ...source
        } = activeVersion ?? {};
        const preferred =
          variants.find(({ type }) => type === "CARD") ?? variants[0];
        return {
          ...item,
          canManage: manage,
          canRetry:
            item.canRetry &&
            hasPermission(staff.roles, PERMISSION.CONTENT_UPDATE),
          selectedPreviewUrl: selectedPreview(sourceUrl, options),
          activeImage: activeVersion
            ? {
                ...source,
                originalUrl: sourcePreview(providerSourceUrl ?? null),
                previewUrl: publicArtworkUrl(preferred?.objectKey),
                variants: variants.map(({ objectKey, ...variant }) => ({
                  ...variant,
                  url: publicArtworkUrl(objectKey),
                })),
              }
            : null,
          choices: manage ? choices(item.purpose, ownerReferences) : [],
        };
      },
    ),
    additions: canManageArtwork(staff, false)
      ? (["POSTER", "HERO_ART"] as const)
          .filter(
            (purpose) =>
              !items.some(
                (item) =>
                  item.purpose === purpose && item.ownerReferences === null,
              ),
          )
          .map((purpose) => ({ purpose, choices: choices(purpose, null) }))
          .filter((item) => item.choices.length)
      : [],
  };
}

export type EditorialArtwork = Awaited<ReturnType<typeof readEditorialArtwork>>;

export async function replaceEditorialArtwork(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  document: EditorialDocument,
  input: ReplaceRequest,
  requestId: string,
) {
  if (!mediaSwitchEnabled(process.env.MEDIA_INGESTION_ENABLED))
    throw new EditorialDraftError("MEDIA_INGESTION_PAUSED");
  const option = approvedOptions(document).find(
    ({ key, purpose }) => key === input.key && purpose === input.purpose,
  );
  if (!option?.image.sourceUrl) throw new EditorialDraftError("INVALID_INPUT");
  const { image, purpose } = option;
  const providerSourceUrl = option.image.sourceUrl;
  const { kind, identity } = image.owner;
  if (!canManageArtwork(staff, kind === "PERSON"))
    throw new EditorialDraftError("FORBIDDEN");
  await db.$transaction(async (tx) => {
    const title = await tx.title.findFirst({
      where: { id: titleId, deletedAt: null },
      select: { id: true },
    });
    if (!title) throw new EditorialDraftError("NOT_FOUND");
    const owner =
      kind === "TITLE"
        ? { titleId }
        : kind === "SEASON"
          ? {
              seasonId:
                (
                  await tx.season.findFirst({
                    where: {
                      seriesTitleId: titleId,
                      providerMappings: { some: providerMappingKey(identity) },
                    },
                    select: { id: true },
                  })
                )?.id ?? null,
            }
          : {
              personId:
                (
                  await tx.person.findFirst({
                    where: {
                      credits: { some: { titleId } },
                      mappings: {
                        some: {
                          provider: identity.provider,
                          providerPersonId: identity.id,
                        },
                      },
                    },
                    select: { id: true },
                  })
                )?.id ?? null,
            };
    if (!Object.values(owner).some(Boolean))
      throw new EditorialDraftError("NOT_FOUND");
    const result = await reserveSelectedArtwork(
      tx,
      {
        ...owner,
        purpose,
        sourceType: image.sourceType,
        provider: image.provenance.identity.provider,
        providerSourceUrl,
        providerAssetId: image.providerAssetId,
        selectionReason: "Editorial replacement",
        sourceWidth: image.width,
        sourceHeight: image.height,
      },
      input,
    );
    if (result?.outcome === "CONFLICT")
      throw new EditorialDraftError("MEDIA_SELECTION_CONFLICT");
    if (result?.outcome === "UNAVAILABLE")
      throw new EditorialDraftError("NOT_FOUND");
    if (result?.outcome === "UNCHANGED") return;
    await appendAuditEvent(tx, {
      actorId: staff.userId,
      actorRoles: [...staff.roles],
      action: "catalogue.media.selection_changed",
      targetType: "title",
      targetId: titleId,
      result: "SUCCESS",
      requestId,
      changes: {
        mediaVersionId: {
          before: input.selectionId,
          after: result?.operationId ?? null,
        },
      },
    });
  });
  return readEditorialArtwork(db, staff, titleId, document);
}

async function loadArtworkTarget(
  db: PrismaClient,
  titleId: string,
  assetId: string,
) {
  const title = await db.title.findFirst({
    where: { id: titleId, deletedAt: null },
    select: { id: true },
  });
  if (!title) throw new EditorialDraftError("NOT_FOUND");
  const asset = await db.mediaAsset.findFirst({
    where: { id: assetId, ...catalogueArtworkForTitle(titleId) },
    select: { id: true, titleId: true, seasonId: true, personId: true },
  });
  if (!asset) throw new EditorialDraftError("NOT_FOUND");
  const ownerId = asset.titleId ?? asset.seasonId ?? asset.personId;
  if (!ownerId) throw new EditorialDraftError("NOT_FOUND");
  return {
    mediaAssetId: asset.id,
    ownerId,
    ownerType: asset.titleId ? "TITLE" : asset.seasonId ? "SEASON" : "PERSON",
  } as const;
}

async function invokeProcessor(
  action: "history" | "rollback",
  input: object,
  requestId: string,
) {
  const settings = mediaProcessorWorkerSchema.safeParse({
    origin: process.env.MEDIA_PROCESSOR_ORIGIN,
    secret: process.env.MEDIA_PROCESSOR_INVOCATION_SECRET,
  });
  if (
    !settings.success ||
    (process.env.NODE_ENV === "production" &&
      new URL(settings.data.origin).protocol !== "https:")
  )
    throw new EditorialDraftError("MEDIA_PROCESSOR_UNAVAILABLE");
  try {
    const response = await fetch(
      new URL(`/internal/media/${action}`, settings.data.origin),
      {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: {
          authorization: `Bearer ${settings.data.secret}`,
          "content-type": "application/json",
          "x-request-id": requestId,
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(25_000),
      },
    );
    const receipt = z
      .object({
        ok: z.boolean(),
        outcome: z.string(),
        code: z.string().optional(),
        retryable: z.boolean(),
        history: z.unknown().optional(),
      })
      .parse(await response.json());
    if (receipt.ok !== response.ok)
      throw new Error("Unexpected media processor response.");
    return receipt;
  } catch {
    throw new EditorialDraftError("MEDIA_PROCESSOR_UNAVAILABLE");
  }
}

const historySchema = z.array(
  z.object({
    id: z.string(),
    expiresAt: z.string().nullable(),
    replacedAt: z.string().nullable(),
    canRollback: z.boolean(),
    state: z.string(),
    unavailableReason: z.string().nullable(),
    variants: z
      .array(z.object({ objectKey: z.string(), type: z.string() }))
      .max(3),
  }),
);

export async function readEditorialArtworkHistory(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  assetId: string,
  requestId: string,
) {
  const target = await loadArtworkTarget(db, titleId, assetId);
  const response = await invokeProcessor("history", target, requestId);
  const history = historySchema.safeParse(response.history);
  if (!response.ok || !history.success)
    throw new EditorialDraftError("MEDIA_PROCESSOR_UNAVAILABLE");
  return history.data.map(({ variants, ...version }) => ({
    ...version,
    canRollback:
      version.canRollback &&
      canManageArtwork(staff, target.ownerType === "PERSON"),
    previewUrl: publicArtworkUrl(
      (variants.find(({ type }) => type === "CARD") ?? variants[0])?.objectKey,
    ),
  }));
}

export type EditorialArtworkHistory = Awaited<
  ReturnType<typeof readEditorialArtworkHistory>
>;

export async function rollbackEditorialArtwork(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  input: RollbackRequest,
  requestId: string,
) {
  const target = await loadArtworkTarget(db, titleId, input.assetId);
  if (!canManageArtwork(staff, target.ownerType === "PERSON"))
    throw new EditorialDraftError("FORBIDDEN");
  const audit = {
    actorId: staff.userId,
    actorRoles: [...staff.roles],
    targetType: "mediaAssetVersion",
    targetId: input.versionId,
    requestId,
    changes: {
      mediaVersionId: {
        before: input.currentVersionId,
        after: input.versionId,
      },
    },
  };
  await appendAuditEvent(db, {
    ...audit,
    action: "catalogue.media.rollback_requested",
    result: "SUCCESS",
  });
  const response = await invokeProcessor(
    "rollback",
    {
      ...target,
      mediaAssetVersionId: input.versionId,
      expectedCurrentVersionId: input.currentVersionId,
      expectedLifecycleRevision: input.revision,
    },
    requestId,
  );
  if (!response.ok) {
    if (
      response.code === "CURRENT_VERSION_CHANGED" ||
      response.code === "ROLLBACK_TARGET_CHANGED"
    )
      throw new EditorialDraftError("MEDIA_SELECTION_CONFLICT");
    throw new EditorialDraftError(
      response.retryable
        ? "MEDIA_PROCESSOR_UNAVAILABLE"
        : "MEDIA_ROLLBACK_UNAVAILABLE",
    );
  }
  await appendAuditEvent(db, {
    ...audit,
    action: "catalogue.media.rolled_back",
    result: "SUCCESS",
  });
}
