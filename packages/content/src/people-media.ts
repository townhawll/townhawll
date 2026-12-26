import { appendAuditEvent } from "@townhawll/audit/server";
import {
  hasPermission,
  PERMISSION,
  requirePermission,
} from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { catalogueMediaEnabled } from "@townhawll/db/media-controls";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { catalogueImageProvider } from "@townhawll/integrations/media-source";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import {
  mediaCandidateKey,
  isSupportedMediaSource,
} from "@townhawll/integrations/selection";
import { catalogueArtworkUrl } from "./catalogue-library.ts";
import {
  cataloguePortraitForPerson,
  readArtworkSlots,
  reserveSelectedArtwork,
  retryCatalogueArtwork,
} from "./catalogue-media.ts";
import { catalogueArtworkProviders } from "./discovery-providers.ts";
import { EditorialDraftError } from "./editorial/contracts.ts";
import {
  readArtworkVersionHistory,
  rollbackArtworkVersion,
  sourcePreview,
} from "./editorial/media.ts";
import {
  scheduleMediaDispatch,
  type MediaDispatchScheduler,
} from "./media-dispatch.ts";
import type { PersonMutationRequest } from "./people-contracts.ts";
import { PeopleAdminError } from "./people-errors.ts";

type PortraitAction = Exclude<
  PersonMutationRequest,
  { action: "update" | "archive" | "restore" | "delete" }
>;
type Selection = Extract<
  PortraitAction,
  { action: "selectPortrait" | "manualPortrait" }
>;

export async function readPersonPortrait(
  db: Pick<PrismaClient, "mediaAsset">,
  id: string,
) {
  const [slot] = await readArtworkSlots(db, cataloguePortraitForPerson(id));
  if (!slot) return null;
  const { activeVersion, sourceUrl } = slot;
  const image = activeVersion && {
    width: activeVersion.sourceWidth,
    height: activeVersion.sourceHeight,
    sourceByteSize: activeVersion.sourceByteSize,
    previewUrl: catalogueArtworkUrl(
      (
        activeVersion.variants.find(({ type }) => type === "CARD") ??
        activeVersion.variants[0]
      )?.objectKey,
    ),
    variants: activeVersion.variants.map(({ objectKey, ...variant }) => ({
      ...variant,
      url: catalogueArtworkUrl(objectKey),
    })),
  };
  return {
    assetId: slot.id,
    lifecycleRevision: slot.lifecycleRevision,
    currentVersionId: slot.currentVersionId,
    operationId: slot.operationId ?? null,
    state: slot.state,
    canRetry: slot.canRetry,
    failureCode: slot.failureCode ?? null,
    activeImage: image,
    selectedPreviewUrl: sourcePreview(sourceUrl),
  };
}
export type PersonPortrait = Awaited<ReturnType<typeof readPersonPortrait>>;

async function loadPerson(db: Pick<PrismaClient, "person">, id: string) {
  const person = await db.person.findUnique({
    where: { id },
    select: {
      archivedAt: true,
      mappings: {
        select: { providerPersonId: true },
        where: { provider: "TMDB" },
        orderBy: { providerPersonId: "asc" },
      },
    },
  });
  if (!person)
    throw new PeopleAdminError("NOT_FOUND", "This person is unavailable.");
  return person;
}

function requireActive(person: Awaited<ReturnType<typeof loadPerson>>) {
  if (person.archivedAt)
    throw new PeopleAdminError(
      "CONFLICT",
      "Restore this person before changing their portrait.",
    );
}

async function findPortraits(person: Awaited<ReturnType<typeof loadPerson>>) {
  const sources = person.mappings.slice(0, 6);
  const results = await Promise.allSettled(
    sources.map(async ({ providerPersonId }) => {
      const result = await catalogueArtworkProviders.tmdb({
        entity: "person",
        id: providerPersonId,
      });
      return {
        partial: result.partial,
        images: result.images.filter(
          (image) =>
            image.purpose === "PERSON_IMAGE" &&
            image.sourceType === "PROFILE" &&
            image.owner.kind === "PERSON" &&
            image.owner.identity.provider === "TMDB" &&
            image.owner.identity.entity === "person" &&
            image.owner.identity.id === providerPersonId &&
            image.provenance.identity.provider === "TMDB" &&
            image.provenance.identity.entity === "person" &&
            image.provenance.identity.id === providerPersonId &&
            isSupportedMediaSource(image),
        ),
      };
    }),
  );
  const unavailable =
    !!sources.length && results.every((result) => result.status === "rejected");
  const partial =
    sources.length !== person.mappings.length ||
    results.some(
      (result) => result.status === "rejected" || result.value.partial,
    );
  return {
    status: !sources.length
      ? ("unmapped" as const)
      : unavailable
        ? ("unavailable" as const)
        : partial
          ? ("partial" as const)
          : ("available" as const),
    images: new Map(
      results.flatMap((result) =>
        result.status === "fulfilled"
          ? result.value.images
              .slice(0, 48)
              .map((image) => [mediaCandidateKey(image), image] as const)
          : [],
      ),
    ),
  };
}

function projectPortraits({
  status,
  images,
}: Awaited<ReturnType<typeof findPortraits>>) {
  return {
    status,
    choices: [...images].map(([key, image]) => ({
      key,
      provider: image.provenance.identity.provider,
      language: image.languageCode,
      width: image.width,
      height: image.height,
      previewUrl: providerPreviewImageUrl(image),
      largePreviewUrl: providerPreviewImageUrl(image, "preview"),
    })),
  };
}
export type PersonPortraitDiscovery = ReturnType<typeof projectPortraits>;

async function lockPerson(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM people WHERE id = ${id} FOR UPDATE`;
  const person = await loadPerson(tx, id);
  requireActive(person);
  return person;
}

async function selectPortrait(
  db: PrismaClient,
  staff: StaffContext,
  id: string,
  person: Awaited<ReturnType<typeof loadPerson>>,
  input: Selection,
  requestId: string,
  dispatch?: MediaDispatchScheduler,
) {
  const discovered =
    input.action === "selectPortrait" ? await findPortraits(person) : null;
  const image =
    input.action === "selectPortrait"
      ? discovered?.images.get(input.key)
      : undefined;
  if (input.action === "selectPortrait" && !image)
    throw new EditorialDraftError(
      discovered?.status === "unavailable" || discovered?.status === "partial"
        ? "MEDIA_DISCOVERY_UNAVAILABLE"
        : "MEDIA_CANDIDATE_UNAVAILABLE",
    );
  const url = sourcePreview(
    input.action === "manualPortrait" ? input.url : (image?.sourceUrl ?? null),
  );
  if (!url || catalogueImageProvider(new URL(url)) !== "TMDB")
    throw new PeopleAdminError(
      "INVALID_INPUT",
      "Enter a supported TMDB portrait URL.",
    );
  const operationId = await db.$transaction(async (tx) => {
    const current = await lockPerson(tx, id);
    if (
      image &&
      !current.mappings.some(
        ({ providerPersonId }) => providerPersonId === image.owner.identity.id,
      )
    )
      throw new EditorialDraftError("MEDIA_SELECTION_CONFLICT");
    if (!(await catalogueMediaEnabled(tx, "INGESTION")))
      throw new EditorialDraftError("MEDIA_INGESTION_PAUSED");
    const result = await reserveSelectedArtwork(
      tx,
      {
        personId: id,
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
        provider: "TMDB",
        providerSourceUrl: url,
        ...(image && {
          providerAssetId: image.providerAssetId,
          sourceWidth: image.width,
          sourceHeight: image.height,
        }),
        selectionReason: input.assetId
          ? "Editorial portrait replacement"
          : "Editorial portrait addition",
      },
      input,
    );
    if (result?.outcome === "CONFLICT")
      throw new EditorialDraftError("MEDIA_SELECTION_CONFLICT");
    if (result?.outcome === "UNAVAILABLE")
      throw new PeopleAdminError("NOT_FOUND", "This portrait is unavailable.");
    if (!result || result.outcome === "UNCHANGED") return null;
    await appendAuditEvent(tx, {
      actorId: staff.userId,
      actorRoles: [...staff.roles],
      targetType: "person",
      targetId: id,
      requestId,
      action: "catalogue.media.selection_changed",
      result: "SUCCESS",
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
    return result.outcome === "QUEUED" ? result.operationId : null;
  });
  if (operationId) scheduleMediaDispatch(db, [operationId], dispatch);
}

export async function executePersonPortrait(
  db: PrismaClient,
  staff: StaffContext,
  id: string,
  input: PortraitAction,
  requestId: string,
  dispatch?: MediaDispatchScheduler,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_READ);
  const canManage =
    hasPermission(staff.roles, PERMISSION.CONTENT_UPDATE) &&
    hasPermission(staff.roles, PERMISSION.CONTENT_OVERRIDE);
  if (input.action !== "portraitHistory" && input.action !== "portraitStatus") {
    requirePermission(staff.roles, PERMISSION.CONTENT_UPDATE);
    requirePermission(staff.roles, PERMISSION.CONTENT_OVERRIDE);
  }
  const person = await loadPerson(db, id);
  if (input.action === "portraitStatus") return readPersonPortrait(db, id);
  const owner = { ownerId: id, ownerType: "PERSON" as const };
  if (input.action === "portraitHistory") {
    const asset = await db.mediaAsset.findFirst({
      where: cataloguePortraitForPerson(id),
      select: { id: true },
    });
    return asset
      ? readArtworkVersionHistory(
          { ...owner, mediaAssetId: asset.id },
          requestId,
          canManage && !person.archivedAt,
        )
      : [];
  }
  requireActive(person);
  switch (input.action) {
    case "discoverPortraits":
      return projectPortraits(await findPortraits(person));
    case "selectPortrait":
    case "manualPortrait":
      await selectPortrait(db, staff, id, person, input, requestId, dispatch);
      break;
    case "retryPortrait": {
      await db.$transaction(async (tx) => {
        await lockPerson(tx, id);
        const scope = cataloguePortraitForPerson(id);
        if (
          !(await tx.mediaAssetVersion.findFirst({
            where: { id: input.operationId, asset: scope },
            select: { id: true },
          }))
        )
          throw new PeopleAdminError(
            "NOT_FOUND",
            "This portrait operation is unavailable.",
          );
        const result = await retryCatalogueArtwork(
          tx,
          scope,
          input.operationId,
        );
        if (!result) throw new EditorialDraftError("MEDIA_INGESTION_PAUSED");
        if (!result.count)
          throw new EditorialDraftError("MEDIA_RETRY_UNAVAILABLE");
        await appendAuditEvent(tx, {
          actorId: staff.userId,
          actorRoles: [...staff.roles],
          targetType: "mediaAssetVersion",
          targetId: input.operationId,
          requestId,
          action: "catalogue.media.retry",
          result: "SUCCESS",
        });
      });
      scheduleMediaDispatch(db, [input.operationId], dispatch);
      break;
    }
    case "rollbackPortrait": {
      const asset = await db.mediaAsset.findFirst({
        where: cataloguePortraitForPerson(id),
        select: { id: true },
      });
      if (!asset)
        throw new PeopleAdminError(
          "NOT_FOUND",
          "This portrait is unavailable.",
        );
      await rollbackArtworkVersion(
        db,
        staff,
        { ...owner, mediaAssetId: asset.id },
        input,
        requestId,
      );
      break;
    }
  }
  return readPersonPortrait(db, id);
}
