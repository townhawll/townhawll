import { randomUUID } from "node:crypto";
import type { CatalogueMediaMessage } from "@townhawll/config/queue-env";
import { catalogueMediaEnabled } from "@townhawll/db/media-controls";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { catalogueObjectKey } from "@townhawll/storage/catalogue-key";

type MediaDatabase = Pick<PrismaClient, "mediaAssetVersion">;
type ArtworkSelection = Prisma.MediaAssetCreateManyInput & {
  purpose: "POSTER" | "HERO_ART" | "PERSON_IMAGE";
  providerSourceUrl: string;
};

/** Persist an editorial selection while holding the same slot lock as activation. */
export async function reserveSelectedArtwork(
  tx: Prisma.TransactionClient,
  data: ArtworkSelection,
  expected?: {
    assetId: string | null;
    revision: number | null;
    selectionId: string | null;
  },
) {
  const slot = {
    titleId: data.titleId ?? null,
    seasonId: data.seasonId ?? null,
    personId: data.personId ?? null,
    purpose: data.purpose,
  };
  const created = await tx.mediaAsset.createMany({
    data,
    skipDuplicates: true,
  });
  const { id } = await tx.mediaAsset.findFirstOrThrow({
    where: slot,
    select: { id: true },
  });
  await tx.$queryRaw`SELECT id FROM media_assets WHERE id = ${id} FOR UPDATE`;
  const asset = await tx.mediaAsset.findUniqueOrThrow({
    where: { id },
    select: {
      visibility: true,
      lifecycleRevision: true,
      currentVersionId: true,
      providerSourceUrl: true,
      currentVersion: { select: { providerSourceUrl: true } },
      versions: {
        where: { selectionRevision: { not: null } },
        select: {
          id: true,
          providerSourceUrl: true,
          status: true,
          activatedAt: true,
        },
        take: 1,
      },
    },
  });
  if (asset.visibility !== "PUBLIC") return { outcome: "UNAVAILABLE" as const };
  const selected = asset.versions[0];
  if (
    expected &&
    (expected.assetId
      ? expected.assetId !== id ||
        expected.revision !== asset.lifecycleRevision ||
        expected.selectionId !== (selected?.id ?? null)
      : !created.count ||
        expected.revision !== null ||
        expected.selectionId !== null)
  )
    return { outcome: "CONFLICT" as const };
  // A title import may adopt a shared portrait, but cannot replace its existing selection.
  if (
    !expected &&
    slot.personId &&
    (asset.currentVersionId ||
      selected ||
      (asset.providerSourceUrl &&
        asset.providerSourceUrl !== data.providerSourceUrl))
  )
    return;
  if (
    selected?.providerSourceUrl === data.providerSourceUrl &&
    selected.status !== "DELETED" &&
    selected.status !== "DELETING" &&
    (!selected.activatedAt || selected.id === asset.currentVersionId)
  )
    return { outcome: "UNCHANGED" as const };
  if (selected)
    await tx.mediaAssetVersion.update({
      where: { id: selected.id },
      data: { selectionRevision: null, dispatchAfter: null },
    });
  if (
    asset.currentVersionId &&
    asset.currentVersion?.providerSourceUrl === data.providerSourceUrl
  )
    return selected
      ? {
          outcome: "RESELECTED_ACTIVE" as const,
          versionId: asset.currentVersionId,
        }
      : { outcome: "UNCHANGED" as const };
  const version = await tx.mediaAssetVersion.create({
    data: {
      id: randomUUID(),
      mediaAssetId: id,
      processingVersion: "v1",
      processingProfile:
        data.purpose === "POSTER"
          ? "poster"
          : data.purpose === "HERO_ART"
            ? "hero"
            : "portrait",
      providerSourceUrl: data.providerSourceUrl,
      selectionRevision: asset.lifecycleRevision,
      dispatchAfter: new Date(),
    },
    select: { id: true },
  });
  return { outcome: "QUEUED" as const, operationId: version.id };
}

/** Claim due rows before publishing. A crash or ambiguous send leaves the row due again. */
export async function dispatchCatalogueMedia(
  db: MediaDatabase,
  publish: (messages: CatalogueMediaMessage[]) => Promise<void>,
  operationIds?: string[],
) {
  const now = new Date();
  const candidates = await db.mediaAssetVersion.findMany({
    where: {
      dispatchAfter: { lte: now },
      ...(operationIds && { id: { in: operationIds } }),
    },
    orderBy: [{ dispatchAfter: "asc" }, { id: "asc" }],
    select: { id: true, dispatchAfter: true },
    take: operationIds ? operationIds.length : 10,
  });
  let published = 0,
    deferred = 0;
  // Scheduled recovery retains single-message delivery. Immediate publication
  // uses bounded batches of committed IDs and the same compare-and-swap lease.
  const batchSize = operationIds ? 20 : 1;
  for (let offset = 0; offset < candidates.length; offset += batchSize) {
    const lease = new Date(Date.now() + 60_000);
    const claimed = await db.mediaAssetVersion.updateManyAndReturn({
      where: {
        OR: candidates
          .slice(offset, offset + batchSize)
          .map(({ id, dispatchAfter }) => ({ id, dispatchAfter })),
      },
      data: { dispatchAfter: lease },
      select: { id: true },
    });
    if (!claimed.length) continue;
    try {
      await publish(claimed.map(({ id }) => ({ version: 1, operationId: id })));
      await db.mediaAssetVersion.updateMany({
        where: {
          id: { in: claimed.map(({ id }) => id) },
          dispatchAfter: lease,
        },
        data: { dispatchAfter: null },
      });
      published += claimed.length;
    } catch {
      // The publish may have succeeded. The processor's existing claim fences duplicates.
      deferred += claimed.length;
    }
  }
  return { published, deferred };
}

export function catalogueArtworkForTitle(
  titleId: string,
): Prisma.MediaAssetWhereInput {
  return {
    visibility: "PUBLIC",
    OR: [
      { titleId, purpose: { in: ["POSTER", "HERO_ART"] } },
      { season: { seriesTitleId: titleId }, purpose: "POSTER" },
      { person: { credits: { some: { titleId } } }, purpose: "PERSON_IMAGE" },
    ],
  };
}

export async function titlePosterReady(
  db: Pick<PrismaClient, "mediaAsset">,
  titleId: string,
) {
  const asset = await db.mediaAsset.findFirst({
    where: {
      titleId,
      purpose: "POSTER",
      visibility: "PUBLIC",
    },
    select: titlePosterSelect,
  });
  return completeTitlePoster(titleId, asset);
}

export const titlePosterSelect = {
  id: true,
  currentVersion: {
    select: {
      id: true,
      status: true,
      processingProfile: true,
      activatedAt: true,
      deletedAt: true,
      failureStage: true,
      variants: {
        select: {
          type: true,
          objectKey: true,
          byteSize: true,
          mimeType: true,
          width: true,
          height: true,
          contentHash: true,
        },
      },
    },
  },
} satisfies Prisma.MediaAssetSelect;

export function completeTitlePoster(
  ownerId: string,
  asset:
    | Prisma.MediaAssetGetPayload<{ select: typeof titlePosterSelect }>
    | null
    | undefined,
  ownerType: "TITLE" | "SEASON" = "TITLE",
) {
  const version = asset?.currentVersion;
  if (
    !asset ||
    !version ||
    version.processingProfile !== "poster" ||
    version.status !== "READY" ||
    !version.activatedAt ||
    version.deletedAt ||
    version.failureStage !== null ||
    version.variants.length !== 2
  )
    return false;
  const identity = {
    ownerType,
    ownerId,
    mediaAssetId: asset.id,
    mediaAssetVersionId: version.id,
  };
  return (["CARD", "MASTER"] as const).every((type) =>
    version.variants.some(
      (variant) =>
        variant.type === type &&
        variant.objectKey === catalogueObjectKey(identity, type, "webp") &&
        variant.mimeType === "image/webp" &&
        variant.byteSize > 0n &&
        variant.width > 0 &&
        variant.height > 0 &&
        variant.contentHash !== null &&
        /^[a-f0-9]{64}$/.test(variant.contentHash),
    ),
  );
}

export async function readCatalogueArtwork(
  db: Pick<PrismaClient, "mediaAsset">,
  titleId: string,
) {
  const [posterReady, items] = await Promise.all([
    titlePosterReady(db, titleId),
    readArtworkSlots(db, catalogueArtworkForTitle(titleId)),
  ]);
  return { posterReady, items };
}

export function cataloguePortraitForPerson(
  personId: string,
): Prisma.MediaAssetWhereInput {
  return { personId, purpose: "PERSON_IMAGE", visibility: "PUBLIC" };
}

export async function readArtworkSlots(
  db: Pick<PrismaClient, "mediaAsset">,
  where: Prisma.MediaAssetWhereInput,
) {
  const slots = await db.mediaAsset.findMany({
    where,
    orderBy: [{ purpose: "asc" }, { id: "asc" }],
    select: {
      id: true,
      titleId: true,
      purpose: true,
      lifecycleRevision: true,
      providerSourceUrl: true,
      currentVersionId: true,
      person: {
        select: {
          name: true,
          mappings: { select: { provider: true, providerPersonId: true } },
        },
      },
      season: {
        select: {
          seasonNumber: true,
          providerMappings: { select: { provider: true, providerId: true } },
        },
      },
      currentVersion: {
        select: {
          status: true,
          failureStage: true,
          providerSourceUrl: true,
          sourceWidth: true,
          sourceHeight: true,
          sourceByteSize: true,
          variants: {
            orderBy: { type: "asc" },
            select: {
              type: true,
              objectKey: true,
              width: true,
              height: true,
              byteSize: true,
            },
          },
        },
      },
      versions: {
        where: { selectionRevision: { not: null } },
        select: {
          id: true,
          status: true,
          claimExpiresAt: true,
          activatedAt: true,
          updatedAt: true,
          dispatchAfter: true,
          failureMessage: true,
          failureRetryable: true,
          providerSourceUrl: true,
        },
        take: 1,
      },
    },
  });
  const now = new Date();
  const abandonedBy = new Date(now.getTime() - 15 * 60_000);
  return slots.map((slot) => {
    const version = slot.versions[0];
    const active = slot.currentVersionId !== null;
    const expired =
      version?.status === "PROCESSING" &&
      !!version.claimExpiresAt &&
      version.claimExpiresAt <= now;
    const abandoned =
      !!version &&
      !version.failureMessage &&
      !version.dispatchAfter &&
      !version.activatedAt &&
      ["PENDING", "READY"].includes(version.status) &&
      version.updatedAt <= abandonedBy;
    const canRetry =
      !!version &&
      !version.dispatchAfter &&
      !version.activatedAt &&
      (version.failureRetryable === true || expired || abandoned);
    const state = !version
      ? active
        ? "ACTIVE"
        : "NOT_QUEUED"
      : slot.currentVersionId === version.id
        ? "ACTIVE"
        : version.activatedAt
          ? "SUPERSEDED"
          : version.dispatchAfter
            ? "QUEUED"
            : version.failureMessage || expired || abandoned
              ? "FAILED"
              : version.status === "READY"
                ? "ACTIVATING"
                : version.status;
    return {
      id: slot.id,
      operationId: version?.id,
      purpose: slot.purpose,
      lifecycleRevision: slot.lifecycleRevision,
      currentVersionId: slot.currentVersionId,
      sourceUrl:
        version?.providerSourceUrl ??
        slot.currentVersion?.providerSourceUrl ??
        slot.providerSourceUrl,
      activeVersion: slot.currentVersion && {
        providerSourceUrl: slot.currentVersion.providerSourceUrl,
        sourceWidth: slot.currentVersion.sourceWidth,
        sourceHeight: slot.currentVersion.sourceHeight,
        sourceByteSize:
          slot.currentVersion.sourceByteSize === null
            ? null
            : Number(slot.currentVersion.sourceByteSize),
        variants: slot.currentVersion.variants.map((variant) => ({
          ...variant,
          byteSize: Number(variant.byteSize),
        })),
      },
      ownerReferences:
        slot.person?.mappings.map(
          ({ provider, providerPersonId }) =>
            `${provider}:person:${providerPersonId}`,
        ) ??
        slot.season?.providerMappings.map(
          ({ provider, providerId }) => `${provider}:${providerId}`,
        ) ??
        null,
      personName: slot.person?.name,
      seasonNumber: slot.season?.seasonNumber,
      active,
      state,
      canRetry,
      failureCode:
        state === "FAILED"
          ? (version?.failureMessage ??
            (abandoned ? "DELIVERY_NOT_CONFIRMED" : "PROCESSING_LEASE_EXPIRED"))
          : undefined,
    };
  });
}

export type CatalogueArtworkStatus = Awaited<
  ReturnType<typeof readCatalogueArtwork>
>;

export function catalogueArtworkRetryWhere(
  now: Date,
): Prisma.MediaAssetVersionWhereInput {
  return {
    selectionRevision: { not: null },
    activatedAt: null,
    dispatchAfter: null,
    OR: [
      {
        status: { in: ["PENDING", "READY", "FAILED"] },
        failureRetryable: true,
      },
      { status: "PROCESSING", claimExpiresAt: { lte: now } },
      {
        status: { in: ["PENDING", "READY"] },
        failureStage: null,
        updatedAt: { lte: new Date(now.getTime() - 15 * 60_000) },
      },
    ],
  };
}

export async function retryCatalogueArtwork(
  tx: Prisma.TransactionClient,
  asset: Prisma.MediaAssetWhereInput,
  operationId: string,
) {
  if (!(await catalogueMediaEnabled(tx, "INGESTION"))) return null;
  // Share the asset lock with title deletion and other lifecycle operations.
  await tx.$queryRaw`
    SELECT a.id FROM media_assets a
    JOIN media_asset_versions v ON v.media_asset_id = a.id
    WHERE v.id = ${operationId} FOR UPDATE OF a`;
  const now = new Date();
  return tx.mediaAssetVersion.updateMany({
    where: { id: operationId, asset, ...catalogueArtworkRetryWhere(now) },
    data: { dispatchAfter: now },
  });
}

/** Called inside the title transaction, after locking the title. Shared portraits are independent. */
export async function cancelDeletedTitleArtwork(
  tx: Prisma.TransactionClient,
  titleId: string,
) {
  const assets = await tx.$queryRaw<{ id: string }[]>`
    SELECT a.id FROM media_assets a
    WHERE a.title_id = ${titleId} OR a.season_id IN (
      SELECT id FROM seasons WHERE series_title_id = ${titleId}
    )
    ORDER BY a.id FOR UPDATE OF a`;
  const ids = assets.map(({ id }) => id);
  if (!ids.length) return true;

  // Claims and retry delivery update version rows directly. Lock them before deciding.
  await tx.$queryRaw`
    SELECT v.id FROM media_asset_versions v JOIN media_assets a ON a.id = v.media_asset_id
    WHERE a.title_id = ${titleId} OR a.season_id IN (
      SELECT id FROM seasons WHERE series_title_id = ${titleId}
    )
    ORDER BY v.id FOR UPDATE OF v`;
  const busy = await tx.mediaAssetVersion.count({
    where: {
      mediaAssetId: { in: ids },
      OR: [
        { status: "DELETING" },
        { status: "PROCESSING", claimExpiresAt: { gt: new Date() } },
      ],
    },
  });
  if (busy) return false;

  await tx.mediaAssetVersion.updateMany({
    where: {
      mediaAssetId: { in: ids },
      activatedAt: null,
      status: { in: ["PENDING", "PROCESSING", "READY", "FAILED"] },
      OR: [
        { selectionRevision: { not: null } },
        { dispatchAfter: { not: null } },
      ],
    },
    data: {
      status: "FAILED",
      selectionRevision: null,
      dispatchAfter: null,
      claimToken: null,
      claimExpiresAt: null,
      cleanupBlocked: true,
      failureStage: "lifecycle",
      failureMessage: "TITLE_DELETED",
      failureRetryable: false,
    },
  });
  await tx.mediaAsset.updateMany({
    where: { id: { in: ids } },
    data: { lifecycleRevision: { increment: 1 } },
  });
  return true;
}
