import {
  scheduleMediaDispatch,
  type MediaDispatchScheduler,
} from "../media-dispatch.ts";
import { appendAuditEvent } from "@townhawll/audit/server";
import { hasPermission, PERMISSION } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { mediaProcessorWorkerSchema } from "@townhawll/config/queue-env";
import { catalogueMediaEnabled } from "@townhawll/db/media-controls";
import type { PrismaClient } from "@townhawll/db/runtime-client";
import type { MediaCandidate } from "@townhawll/integrations/contracts";
import {
  providerIdentityKey,
  providerMappingKey,
} from "@townhawll/integrations/identity";
import { catalogueImageProvider } from "@townhawll/integrations/media-source";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import { z } from "zod";
import { catalogueTitleId } from "../catalogue-edit-contracts.ts";
import { catalogueArtworkUrl } from "../catalogue-library.ts";
import {
  catalogueArtworkForTitle,
  readCatalogueArtwork,
  reserveSelectedArtwork,
  retryCatalogueArtwork,
} from "../catalogue-media.ts";
import {
  EditorialDraftError,
  type EditorialDocument,
  type replaceArtworkRequest,
  type rollbackArtworkRequest,
} from "./contracts.ts";
import {
  currentEditorialEdits,
  editorialMediaOptions,
  materializeEditorial,
  optionalEditorialArtwork,
} from "./document.ts";

type ReplaceRequest = z.infer<typeof replaceArtworkRequest>;
type RollbackRequest = z.infer<typeof rollbackArtworkRequest>;

function approvedOptions(document: EditorialDocument | null) {
  if (!document) return [];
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

async function hasMultipleCatalogueSeasons(
  db: Pick<PrismaClient, "seriesMetadata" | "season">,
  titleId: string,
) {
  const metadata = await db.seriesMetadata.findUnique({
    where: { titleId },
    select: { numberOfSeasons: true },
  });
  return (
    (metadata?.numberOfSeasons ?? 0) > 1 ||
    (await db.season.count({
      where: { seriesTitleId: titleId, seasonNumber: { gt: 0 } },
    })) > 1
  );
}

export function sourcePreview(sourceUrl: string | null) {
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
  document: EditorialDocument | null,
  manual = false,
) {
  const { posterReady, items } = await readCatalogueArtwork(db, titleId);
  const options = approvedOptions(document);
  const missing =
    manual && canManageArtwork(staff, false)
      ? await Promise.all([
          (await hasMultipleCatalogueSeasons(db, titleId))
            ? db.season.findMany({
                where: {
                  seriesTitleId: titleId,
                  media: { none: { purpose: "POSTER" } },
                },
                select: { id: true, seasonNumber: true, name: true },
                orderBy: { seasonNumber: "asc" },
              })
            : [],
          canManageArtwork(staff, true)
            ? db.person.findMany({
                where: {
                  credits: { some: { titleId, featuredOrder: { not: null } } },
                  media: { none: { purpose: "PERSON_IMAGE" } },
                },
                select: { id: true, name: true },
                orderBy: [{ name: "asc" }, { id: "asc" }],
              })
            : [],
        ])
      : null;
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
        largePreviewUrl: providerPreviewImageUrl(image, "preview"),
        provider: image.provenance.identity.provider,
        width: image.width,
        height: image.height,
        language: image.languageCode,
      }));
  }
  return {
    posterReady,
    ...(missing && {
      missingArtwork: [
        ...missing[0].map(({ id, seasonNumber, name }) => ({
          id,
          purpose: "POSTER" as const,
          label: name || `Season ${seasonNumber}`,
        })),
        ...missing[1].map(({ id, name }) => ({
          id,
          purpose: "PERSON_IMAGE" as const,
          label: name,
        })),
      ],
    }),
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
          canRetry: item.canRetry && manage,
          selectedPreviewUrl: selectedPreview(sourceUrl, options),
          activeImage: activeVersion
            ? {
                ...source,
                originalUrl: sourcePreview(providerSourceUrl ?? null),
                previewUrl: catalogueArtworkUrl(preferred?.objectKey),
                variants: variants.map(({ objectKey, ...variant }) => ({
                  ...variant,
                  url: catalogueArtworkUrl(objectKey),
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
          .filter((item) => manual || item.choices.length)
      : [],
  };
}

export type EditorialArtwork = Awaited<ReturnType<typeof readEditorialArtwork>>;

export async function processMissingCatalogueArtwork(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  document: EditorialDocument,
  requestId: string,
  scheduleDispatch?: MediaDispatchScheduler,
) {
  if (!canManageArtwork(staff, false))
    throw new EditorialDraftError("FORBIDDEN");
  const choices = optionalEditorialArtwork(
    materializeEditorial(document),
    currentEditorialEdits(document),
  );
  const operationIds = await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM titles WHERE id = ${titleId} FOR UPDATE`;
      if (
        !(await tx.title.findFirst({
          where: { id: titleId, deletedAt: null },
          select: { id: true },
        }))
      )
        throw new EditorialDraftError("NOT_FOUND");
      if (!(await catalogueMediaEnabled(tx, "INGESTION")))
        throw new EditorialDraftError("MEDIA_INGESTION_PAUSED");
      const [seasons, people] = await Promise.all([
        (await hasMultipleCatalogueSeasons(tx, titleId))
          ? tx.season.findMany({
              where: {
                seriesTitleId: titleId,
                media: { none: { purpose: "POSTER" } },
              },
              select: {
                id: true,
                providerMappings: {
                  where: { provider: "TMDB" },
                  select: { providerId: true },
                },
              },
            })
          : [],
        canManageArtwork(staff, true)
          ? tx.person.findMany({
              where: {
                credits: { some: { titleId, featuredOrder: { not: null } } },
                media: { none: { purpose: "PERSON_IMAGE" } },
              },
              select: {
                id: true,
                mappings: {
                  where: { provider: "TMDB" },
                  select: { providerPersonId: true },
                },
              },
            })
          : [],
      ]);
      const owners = new Map<string, { personId?: string; seasonId?: string }>([
        ...seasons.flatMap(({ id, providerMappings }) =>
          providerMappings.map(
            ({ providerId }) =>
              [`TMDB:${providerId}`, { seasonId: id }] as const,
          ),
        ),
        ...people.flatMap(({ id, mappings }) =>
          mappings.map(
            ({ providerPersonId }) =>
              [`TMDB:person:${providerPersonId}`, { personId: id }] as const,
          ),
        ),
      ]);
      const work = choices.flatMap(({ image, purpose }) => {
        const owner = owners.get(providerIdentityKey(image.owner.identity));
        return owner ? [{ owner, image, purpose }] : [];
      });
      work.sort((a, b) =>
        (a.owner.personId ?? a.owner.seasonId ?? "").localeCompare(
          b.owner.personId ?? b.owner.seasonId ?? "",
        ),
      );
      const queued: string[] = [];
      for (const { owner, image, purpose } of work.slice(0, 100)) {
        const result = await reserveSelectedArtwork(
          tx,
          {
            ...owner,
            purpose,
            provider: image.provenance.identity.provider,
            providerAssetId: image.providerAssetId,
            providerSourceUrl: image.sourceUrl,
            sourceType: image.sourceType,
            sourceWidth: image.width,
            sourceHeight: image.height,
            selectionReason: "Process missing artwork",
          },
          { assetId: null, revision: null, selectionId: null },
        );
        if (result?.outcome !== "QUEUED") continue;
        queued.push(result.operationId);
        await appendAuditEvent(tx, {
          actorId: staff.userId,
          actorRoles: [...staff.roles],
          action: "catalogue.media.selection_changed",
          targetType: "title",
          targetId: titleId,
          result: "SUCCESS",
          requestId,
          changes: {
            mediaVersionId: { before: null, after: result.operationId },
          },
        });
      }
      return queued;
    },
    { timeout: 15_000 },
  );
  scheduleMediaDispatch(db, operationIds, scheduleDispatch);
  return operationIds.length;
}

export const catalogueArtworkTarget = z.strictObject({
  purpose: z.enum(["POSTER", "HERO_ART", "PERSON_IMAGE"]),
  assetId: catalogueTitleId.nullable(),
  seasonId: catalogueTitleId.optional(),
  personId: catalogueTitleId.optional(),
});

export const manualArtworkRequest = catalogueArtworkTarget.extend({
  action: z.literal("manualMedia"),
  url: z.string().max(4096),
  revision: z.int().nonnegative().nullable(),
  selectionId: catalogueTitleId.nullable(),
});

export async function resolveCatalogueArtworkTarget(
  db: Pick<
    PrismaClient,
    "title" | "mediaAsset" | "person" | "season" | "seriesMetadata"
  >,
  staff: StaffContext,
  titleId: string,
  input: z.infer<typeof catalogueArtworkTarget>,
) {
  if (!canManageArtwork(staff, input.purpose === "PERSON_IMAGE"))
    throw new EditorialDraftError("FORBIDDEN");
  if (
    (input.seasonId && input.personId) ||
    (input.assetId && (input.personId || input.seasonId))
  )
    throw new EditorialDraftError("INVALID_INPUT");
  const title = await db.title.findFirst({
    where: { id: titleId, deletedAt: null },
    select: {
      type: true,
      providerMappings: { select: { provider: true, providerId: true } },
    },
  });
  if (!title) throw new EditorialDraftError("NOT_FOUND");
  const current = input.assetId
    ? await db.mediaAsset.findFirst({
        where: {
          ...catalogueArtworkForTitle(titleId),
          id: input.assetId,
          purpose: input.purpose,
        },
        select: { seasonId: true, personId: true },
      })
    : null;
  if (input.assetId && !current) throw new EditorialDraftError("NOT_FOUND");
  const personId = current?.personId ?? input.personId;
  const seasonId = current?.seasonId ?? input.seasonId;
  if (personId) {
    if (input.purpose !== "PERSON_IMAGE")
      throw new EditorialDraftError("INVALID_INPUT");
    const person = await db.person.findFirst({
      where: {
        id: personId,
        credits: {
          some: { titleId, ...(!current && { featuredOrder: { not: null } }) },
        },
      },
      select: {
        mappings: { select: { provider: true, providerPersonId: true } },
      },
    });
    if (!person) throw new EditorialDraftError("INVALID_INPUT");
    return {
      kind: "PERSON" as const,
      owner: { personId },
      title,
      mappings: person.mappings.map(({ provider, providerPersonId }) => ({
        provider,
        providerId: `person:${providerPersonId}`,
      })),
    };
  }
  if (seasonId) {
    if (
      input.purpose !== "POSTER" ||
      (!current && !(await hasMultipleCatalogueSeasons(db, titleId)))
    )
      throw new EditorialDraftError("INVALID_INPUT");
    const season = await db.season.findFirst({
      where: { id: seasonId, seriesTitleId: titleId },
      select: {
        seasonNumber: true,
        providerMappings: { select: { provider: true, providerId: true } },
      },
    });
    if (!season) throw new EditorialDraftError("INVALID_INPUT");
    return {
      kind: "SEASON" as const,
      owner: { seasonId },
      title,
      mappings: season.providerMappings,
      seasonNumber: season.seasonNumber,
    };
  }
  if (input.purpose === "PERSON_IMAGE")
    throw new EditorialDraftError("INVALID_INPUT");
  return {
    kind: "TITLE" as const,
    owner: { titleId },
    title,
    mappings: title.providerMappings,
  };
}

export async function replaceCatalogueArtworkFromUrl(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  input: z.infer<typeof manualArtworkRequest>,
  requestId: string,
  scheduleDispatch?: MediaDispatchScheduler,
  discovered?: { image: MediaCandidate; seriesId?: string | undefined },
) {
  if (!canManageArtwork(staff, input.purpose === "PERSON_IMAGE"))
    throw new EditorialDraftError("FORBIDDEN");
  if (!(await catalogueMediaEnabled(db, "INGESTION")))
    throw new EditorialDraftError("MEDIA_INGESTION_PAUSED");
  const providerSourceUrl = sourcePreview(input.url);
  const provider =
    providerSourceUrl && catalogueImageProvider(new URL(providerSourceUrl));
  if (!providerSourceUrl || !provider)
    throw new EditorialDraftError("INVALID_INPUT");
  const operationId = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM titles WHERE id = ${titleId} FOR UPDATE`;
    const target = await resolveCatalogueArtworkTarget(
      tx,
      staff,
      titleId,
      input,
    );
    if (
      target.kind === "TITLE"
        ? target.title.type === "GAME"
          ? provider === "TMDB"
          : provider !== "TMDB"
        : provider !== "TMDB"
    )
      throw new EditorialDraftError("INVALID_INPUT");
    if (discovered) {
      const { image, seriesId } = discovered;
      const mapping = providerMappingKey(image.owner.identity);
      if (
        target.kind !== image.owner.kind ||
        !target.mappings.some(
          ({ provider, providerId }) =>
            provider === mapping.provider && providerId === mapping.providerId,
        ) ||
        (seriesId &&
          !target.title.providerMappings.some(
            ({ provider, providerId }) =>
              provider === "TMDB" && providerId === `series:${seriesId}`,
          ))
      )
        throw new EditorialDraftError("MEDIA_SELECTION_CONFLICT");
    }
    const sourceType =
      discovered?.image.sourceType ??
      (input.purpose === "PERSON_IMAGE"
        ? "PROFILE"
        : input.purpose === "POSTER"
          ? provider === "TMDB"
            ? "POSTER"
            : "COVER"
          : provider === "TMDB"
            ? "BACKDROP"
            : "ARTWORK");
    const result = await reserveSelectedArtwork(
      tx,
      {
        ...target.owner,
        purpose: input.purpose,
        provider,
        sourceType,
        providerSourceUrl,
        ...(discovered && {
          providerAssetId: discovered.image.providerAssetId,
          sourceWidth: discovered.image.width,
          sourceHeight: discovered.image.height,
        }),
        selectionReason: input.assetId
          ? "Editorial replacement"
          : "Editorial addition",
      },
      input,
    );
    if (result?.outcome === "CONFLICT")
      throw new EditorialDraftError("MEDIA_SELECTION_CONFLICT");
    if (result?.outcome === "UNAVAILABLE")
      throw new EditorialDraftError("NOT_FOUND");
    if (!result || result.outcome === "UNCHANGED") return;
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
          after:
            result.outcome === "RESELECTED_ACTIVE"
              ? result.versionId
              : result.operationId,
        },
      },
    });
    return result?.outcome === "QUEUED" ? result.operationId : undefined;
  });
  if (operationId) scheduleMediaDispatch(db, [operationId], scheduleDispatch);
}

export async function requestCatalogueArtworkRetry(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  operationId: string,
  requestId: string,
  scheduleDispatch?: MediaDispatchScheduler,
) {
  if (!hasPermission(staff.roles, PERMISSION.CONTENT_UPDATE))
    throw new EditorialDraftError("FORBIDDEN");
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM titles WHERE id = ${titleId} FOR UPDATE`;
    if (
      !(await tx.title.findFirst({
        where: { id: titleId, deletedAt: null },
        select: { id: true },
      }))
    )
      throw new EditorialDraftError("NOT_FOUND");
    const version = await tx.mediaAssetVersion.findFirst({
      where: { id: operationId, asset: catalogueArtworkForTitle(titleId) },
      select: { asset: { select: { personId: true } } },
    });
    if (!version) throw new EditorialDraftError("NOT_FOUND");
    if (!canManageArtwork(staff, !!version.asset.personId))
      throw new EditorialDraftError("FORBIDDEN");
    const updated = await retryCatalogueArtwork(
      tx,
      catalogueArtworkForTitle(titleId),
      operationId,
    );
    if (!updated) throw new EditorialDraftError("MEDIA_INGESTION_PAUSED");
    if (!updated.count)
      throw new EditorialDraftError("MEDIA_RETRY_UNAVAILABLE");
    await appendAuditEvent(tx, {
      actorId: staff.userId,
      actorRoles: [...staff.roles],
      action: "catalogue.media.retry",
      targetType: "mediaAssetVersion",
      targetId: operationId,
      result: "SUCCESS",
      requestId,
    });
  });
  scheduleMediaDispatch(db, [operationId], scheduleDispatch);
}

export async function replaceEditorialArtwork(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  document: EditorialDocument,
  input: ReplaceRequest,
  requestId: string,
  scheduleDispatch?: MediaDispatchScheduler,
) {
  if (!(await catalogueMediaEnabled(db, "INGESTION")))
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
  const operationId = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM titles WHERE id = ${titleId} FOR UPDATE`;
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
          after:
            result?.outcome === "RESELECTED_ACTIVE"
              ? result.versionId
              : (result?.operationId ?? null),
        },
      },
    });
    return result?.outcome === "QUEUED" ? result.operationId : undefined;
  });
  if (operationId) scheduleMediaDispatch(db, [operationId], scheduleDispatch);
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

export async function invokeProcessor(
  action: "history" | "rollback" | "inactive-artwork" | "cleanup-artwork",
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
        inactiveArtwork: z.unknown().optional(),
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
  return readArtworkVersionHistory(
    target,
    requestId,
    canManageArtwork(staff, target.ownerType === "PERSON"),
  );
}

export async function readArtworkVersionHistory(
  target: Awaited<ReturnType<typeof loadArtworkTarget>>,
  requestId: string,
  canManage: boolean,
) {
  const response = await invokeProcessor("history", target, requestId);
  const history = historySchema.safeParse(response.history);
  if (!response.ok || !history.success)
    throw new EditorialDraftError("MEDIA_PROCESSOR_UNAVAILABLE");
  return history.data.map(({ variants, ...version }) => ({
    ...version,
    canRollback: version.canRollback && canManage,
    previewUrl: catalogueArtworkUrl(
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
  return rollbackArtworkVersion(db, staff, target, input, requestId);
}

export async function rollbackArtworkVersion(
  db: PrismaClient,
  staff: StaffContext,
  target: Awaited<ReturnType<typeof loadArtworkTarget>>,
  input: Pick<RollbackRequest, "versionId" | "currentVersionId" | "revision">,
  requestId: string,
) {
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
