import { randomUUID } from "node:crypto";
import type { Prisma } from "@townhawll/db/runtime-client";
import { catalogueObjectKey } from "@townhawll/storage/catalogue-r2";

import { databaseTime, type MediaDb } from "./catalogue-media-repository.js";
import {
  isCatalogueMediaIdentifier,
  isCatalogueMediaProfile,
} from "./catalogue-media-request.js";
import { getMediaRetentionState, mediaRetentionMs } from "./media-retention.js";
import { processingProfiles } from "./profiles.js";

export type MediaCleanupTarget = Readonly<{
  mediaAssetId: string;
  mediaAssetVersionId: string;
  titleId?: string;
}>;
type Tx = Prisma.TransactionClient;
const includeOwnerAndVariants = {
  asset: true,
  variants: { orderBy: { type: "asc" } },
} as const;
export type CleanupVersion = Prisma.MediaAssetVersionGetPayload<{
  include: typeof includeOwnerAndVariants;
}>;

export const cleanupGraceMs = 7 * 24 * 60 * 60_000;
const cleanupLeaseMs = 5 * 60_000;

export function validCleanupTarget(target: MediaCleanupTarget) {
  return [
    target.mediaAssetId,
    target.mediaAssetVersionId,
    ...(target.titleId !== undefined ? [target.titleId] : []),
  ].every(isCatalogueMediaIdentifier);
}

function recordArtworkWhere(titleId: string): Prisma.MediaAssetWhereInput {
  return {
    visibility: "PUBLIC",
    OR: [
      {
        titleId,
        title: { deletedAt: null },
        purpose: { in: ["POSTER", "HERO_ART"] },
      },
      {
        season: { seriesTitleId: titleId, series: { deletedAt: null } },
        purpose: "POSTER",
      },
      {
        person: { credits: { some: { titleId, title: { deletedAt: null } } } },
        purpose: "PERSON_IMAGE",
      },
    ],
  };
}

const pendingArtwork: Prisma.MediaAssetVersionWhereInput = {
  status: { not: "DELETED" },
  OR: [
    { status: "PROCESSING" },
    { dispatchAfter: { not: null } },
    {
      status: { in: ["PENDING", "READY"] },
      activatedAt: null,
      selectionRevision: { not: null },
    },
  ],
};

function cleanupContext(titleId: string) {
  return {
    _count: { select: { versions: { where: pendingArtwork } } },
    person: {
      select: {
        name: true,
        _count: {
          select: { credits: { where: { titleId: { not: titleId } } } },
        },
      },
    },
  } satisfies Prisma.MediaAssetSelect;
}

async function recordHasTitle(tx: Tx, titleId: string) {
  return !!(await tx.title.findFirst({
    where: { id: titleId, deletedAt: null },
    select: { id: true },
  }));
}

async function recordCleanupRejection(
  tx: Tx,
  titleId: string,
  version: CleanupVersion,
) {
  const asset = await tx.mediaAsset.findFirst({
    where: { ...recordArtworkWhere(titleId), id: version.mediaAssetId },
    select: cleanupContext(titleId),
  });
  if (!asset) return "ARTWORK_OUTSIDE_RECORD" as const;
  if (version.asset.currentVersionId === version.id)
    return "ACTIVE_VERSION" as const;
  if (version.status === "DELETED") return "ALREADY_CLEANED" as const;
  return recordArtworkProtection(asset, version);
}

function recordArtworkProtection(
  asset: Prisma.MediaAssetGetPayload<{
    select: ReturnType<typeof cleanupContext>;
  }>,
  version: Pick<
    CleanupVersion,
    "dispatchAfter" | "selectionRevision" | "cleanupBlocked"
  >,
) {
  if (asset.person?._count.credits) return "SHARED_ARTWORK" as const;
  if (
    asset._count.versions ||
    version.dispatchAfter ||
    version.selectionRevision !== null
  )
    return "REPLACEMENT_PENDING" as const;
  if (version.cleanupBlocked) return "UNSAFE_STORAGE_HISTORY" as const;
}

async function cleanupProtection(
  tx: Tx,
  target: MediaCleanupTarget,
  version: CleanupVersion,
) {
  if (
    version.cleanupTitleId &&
    target.titleId &&
    version.cleanupTitleId !== target.titleId
  )
    return "ARTWORK_OUTSIDE_RECORD" as const;
  const titleId = version.cleanupTitleId ?? target.titleId;
  if (titleId) return recordCleanupRejection(tx, titleId, version);

  // Maintenance and pre-migration reservations have no known title scope.
  // Apply the same sharing and replacement safeguards across the entire slot.
  if (version.cleanupBlocked) return "UNSAFE_STORAGE_HISTORY" as const;
  if (version.asset.personId) {
    const titles = await tx.credit.groupBy({
      by: ["titleId"],
      where: { personId: version.asset.personId },
      orderBy: { titleId: "asc" },
      take: 2,
    });
    if (titles.length > 1) return "SHARED_ARTWORK" as const;
  }
  if (
    version.dispatchAfter ||
    version.selectionRevision !== null ||
    (await tx.mediaAssetVersion.findFirst({
      where: { ...pendingArtwork, mediaAssetId: version.mediaAssetId },
      select: { id: true },
    }))
  )
    return "REPLACEMENT_PENDING" as const;
}

export function listRecordArtworkCleanup(db: MediaDb, titleId: string) {
  return db.$transaction(async (tx) => {
    if (!(await recordHasTitle(tx, titleId))) return null;
    const now = await databaseTime(tx);
    const assets = await tx.mediaAsset.findMany({
      where: recordArtworkWhere(titleId),
      orderBy: [{ purpose: "asc" }, { id: "asc" }],
      include: {
        ...cleanupContext(titleId),
        season: { select: { seasonNumber: true } },
        versions: {
          where: { status: { not: "DELETED" }, selectedBy: null },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          include: { variants: true },
        },
      },
    });
    return assets.flatMap(({ versions, ...asset }) => {
      return versions.map((version) => {
        const eligibility = cleanupEligibility({ ...version, asset }, now);
        const blocked =
          version.cleanupTitleId && version.cleanupTitleId !== titleId
            ? "ARTWORK_OUTSIDE_RECORD"
            : (recordArtworkProtection(asset, version) ??
              (eligibility.eligible ? null : eligibility.code));
        const retention = getMediaRetentionState(
          asset.currentVersionId,
          version,
          now,
        );
        const knownBytes = version.variants.reduce(
          (sum, row) => sum + row.byteSize,
          0n,
        );
        return {
          assetId: asset.id,
          versionId: version.id,
          purpose: asset.purpose,
          seasonNumber: asset.season?.seasonNumber ?? null,
          personName: asset.person?.name ?? null,
          state: retention.state,
          expiresAt: retention.expiresAt?.toISOString() ?? null,
          createdAt: version.createdAt.toISOString(),
          blocked,
          knownBytes: version.variants.length ? knownBytes.toString() : null,
          previewKey:
            (
              version.variants.find(({ type }) => type === "CARD") ??
              version.variants[0]
            )?.objectKey ?? null,
        };
      });
    });
  });
}

export async function readCleanupVersion(tx: Tx, target: MediaCleanupTarget) {
  // Match activation and rollback's asset → version lock order.
  const assets = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM media_assets WHERE id = ${target.mediaAssetId} FOR UPDATE`;
  if (!assets.length) return { ok: false, code: "ASSET_NOT_FOUND" } as const;
  const versions = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM media_asset_versions
    WHERE id = ${target.mediaAssetVersionId} AND media_asset_id = ${target.mediaAssetId} FOR UPDATE`;
  if (!versions.length) {
    const other = await tx.mediaAssetVersion.findUnique({
      where: { id: target.mediaAssetVersionId },
      select: { id: true },
    });
    return {
      ok: false,
      code: other ? "VERSION_OWNERSHIP_CONFLICT" : "VERSION_NOT_FOUND",
    } as const;
  }
  await tx.$queryRaw`SELECT id FROM media_variants WHERE version_id = ${target.mediaAssetVersionId} FOR SHARE`;
  const version = await tx.mediaAssetVersion.findUniqueOrThrow({
    where: { id: target.mediaAssetVersionId },
    include: includeOwnerAndVariants,
  });
  return { ok: true, version, now: await databaseTime(tx) } as const;
}

export function cleanupEligibility(version: CleanupVersion, now: Date) {
  const retention = getMediaRetentionState(
    version.asset.currentVersionId,
    version,
    now,
  );
  if (retention.state === "ACTIVE")
    return { eligible: false, code: "ACTIVE_VERSION" } as const;
  if (version.status === "DELETED")
    return { eligible: false, code: "ALREADY_CLEANED" } as const;
  if (retention.state === "RETAINED")
    return { eligible: false, code: "WITHIN_RETENTION" } as const;
  if (version.status === "PROCESSING")
    return {
      eligible: false,
      code:
        version.claimExpiresAt && version.claimExpiresAt <= now
          ? "ABANDONED_WRITE_UNCERTAIN"
          : "PROCESSING_IN_PROGRESS",
    } as const;
  if (version.claimExpiresAt && version.claimExpiresAt > now)
    return { eligible: false, code: "CLEANUP_IN_PROGRESS" } as const;
  if (version.status === "DELETING")
    return { eligible: true, reason: "INTERRUPTED_CLEANUP" } as const;
  if (version.cleanupBlocked)
    return { eligible: false, code: "UNSAFE_STORAGE_HISTORY" } as const;
  if (retention.cleanupCandidate)
    return { eligible: true, reason: "RETENTION_EXPIRED" } as const;

  const pastGrace =
    version.updatedAt.getTime() <= now.getTime() - cleanupGraceMs;
  if (
    version.status === "FAILED" &&
    version.failureRetryable === false &&
    !version.activatedAt &&
    !version.replacedAt
  )
    return pastGrace
      ? ({ eligible: true, reason: "PERMANENT_FAILURE" } as const)
      : ({ eligible: false, code: "WITHIN_FAILURE_GRACE" } as const);
  if (
    version.status === "PENDING" &&
    version.selectionRevision === null &&
    !version.claimToken &&
    !version.activatedAt &&
    !version.replacedAt
  )
    return pastGrace
      ? ({ eligible: true, reason: "ABANDONED_PENDING" } as const)
      : ({ eligible: false, code: "WITHIN_FAILURE_GRACE" } as const);
  return {
    eligible: false,
    code:
      version.status === "FAILED"
        ? "PROCESSING_RETRY_AVAILABLE"
        : "VERSION_PROTECTED",
  } as const;
}

export async function planMediaObjects(tx: Tx, version: CleanupVersion) {
  const {
    asset,
    processingProfile: profile,
    processingVersion,
    mediaAssetId,
    id,
  } = version;
  const owner = asset.titleId
    ? ({ ownerType: "TITLE", ownerId: asset.titleId } as const)
    : asset.seasonId
      ? ({ ownerType: "SEASON", ownerId: asset.seasonId } as const)
      : asset.personId
        ? ({ ownerType: "PERSON", ownerId: asset.personId } as const)
        : null;
  if (
    !owner ||
    ![owner.ownerId, mediaAssetId, id].every(isCatalogueMediaIdentifier) ||
    !version.providerSourceUrl ||
    !isCatalogueMediaProfile(owner.ownerType, asset.purpose, profile) ||
    processingProfiles[profile].version !== processingVersion
  )
    return null;
  const identity = { ...owner, mediaAssetId, mediaAssetVersionId: id };
  const objects = processingProfiles[profile].variants.map(
    ({ type, format }) => ({
      type,
      key: catalogueObjectKey(identity, type, format),
      variant: version.variants.find((row) => row.type === type),
    }),
  );
  if (
    version.variants.some(
      (row) =>
        !objects.some(
          ({ type, key }) => row.type === type && row.objectKey === key,
        ),
    )
  )
    return null;
  const foreignKey = await tx.mediaVariant.findFirst({
    where: {
      objectKey: { in: objects.map(({ key }) => key) },
      versionId: { not: id },
    },
    select: { id: true },
  });
  return foreignKey ? null : { identity, profile, objects };
}

export function reserveMediaCleanup(
  db: MediaDb,
  target: MediaCleanupTarget,
  dryRun: boolean,
) {
  return db.$transaction(async (tx) => {
    const record = await readCleanupVersion(tx, target);
    if (!record.ok) return record;
    const { version, now } = record;
    const eligibility = cleanupEligibility(version, now);
    const code =
      target.titleId || version.cleanupTitleId || eligibility.eligible
        ? await cleanupProtection(tx, target, version)
        : undefined;
    if (code) return { ok: false, code } as const;
    if (!eligibility.eligible)
      return { ok: false, code: eligibility.code } as const;
    const plan = await planMediaObjects(tx, version);
    if (!plan) return { ok: false, code: "OBJECT_OWNERSHIP_CONFLICT" } as const;
    const token = randomUUID();
    if (!dryRun)
      await tx.mediaAssetVersion.update({
        where: { id: version.id },
        data: {
          status: "DELETING",
          claimToken: token,
          claimExpiresAt: new Date(now.getTime() + cleanupLeaseMs),
          cleanupTitleId: version.cleanupTitleId ?? target.titleId ?? null,
        },
      });
    return {
      ok: true,
      plan,
      token,
      status: version.status,
      reason: eligibility.reason,
    } as const;
  });
}

export function ownsMediaCleanup(
  db: MediaDb,
  target: MediaCleanupTarget,
  token: string,
  operation: { deleteKey: string } | { finalizeKeys: readonly string[] },
) {
  return db.$transaction(async (tx) => {
    const record = await readCleanupVersion(tx, target);
    if (!record.ok) return false;
    const { version, now } = record;
    if (
      version.asset.currentVersionId === version.id ||
      version.status !== "DELETING" ||
      version.claimToken !== token ||
      !version.claimExpiresAt ||
      version.claimExpiresAt <= now
    )
      return false;
    if (await cleanupProtection(tx, target, version)) return false;
    const plan = await planMediaObjects(tx, version);
    if (!plan) return false;
    if ("deleteKey" in operation)
      return plan.objects.some(({ key }) => key === operation.deleteKey);
    const { finalizeKeys } = operation;
    if (
      plan.objects.length !== finalizeKeys.length ||
      !plan.objects.every(({ key }) => finalizeKeys.includes(key))
    )
      return false;
    await tx.mediaVariant.deleteMany({ where: { versionId: version.id } });
    // Keep the operation ID reserved permanently. A delayed delivery must
    // never be able to recreate the deleted version or reuse its R2 keys.
    await tx.mediaAssetVersion.update({
      where: { id: version.id },
      data: {
        status: "DELETED",
        deletedAt: now,
        claimToken: null,
        claimExpiresAt: null,
      },
    });
    return true;
  });
}

export function releaseMediaCleanup(
  db: MediaDb,
  target: MediaCleanupTarget,
  token: string,
) {
  return db.$transaction((tx) =>
    tx.mediaAssetVersion.updateMany({
      where: {
        id: target.mediaAssetVersionId,
        mediaAssetId: target.mediaAssetId,
        status: "DELETING",
        claimToken: token,
      },
      data: { claimToken: null, claimExpiresAt: null },
    }),
  );
}

export type MediaCleanupCursor = Readonly<{ updatedAt: Date; id: string }>;

export function discoverMediaCleanupCandidates(
  db: MediaDb,
  limit = 20,
  after?: MediaCleanupCursor,
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new RangeError("Media cleanup batch size must be between 1 and 100.");
  return db.$transaction(async (tx) => {
    const now = await databaseTime(tx);
    const versions = await tx.mediaAssetVersion.findMany({
      where: {
        selectedBy: null,
        ...(after && {
          AND: [
            {
              OR: [
                { updatedAt: { gt: after.updatedAt } },
                { updatedAt: after.updatedAt, id: { gt: after.id } },
              ],
            },
          ],
        }),
        OR: [
          {
            status: "DELETING",
            OR: [{ claimExpiresAt: null }, { claimExpiresAt: { lte: now } }],
          },
          {
            status: "READY",
            cleanupBlocked: false,
            claimToken: null,
            activatedAt: { not: null },
            replacedAt: { not: null },
            OR: [
              { deleteAfter: { lte: now } },
              {
                deleteAfter: null,
                replacedAt: { lte: new Date(now.getTime() - mediaRetentionMs) },
              },
            ],
          },
          {
            status: "FAILED",
            cleanupBlocked: false,
            failureRetryable: false,
            claimToken: null,
            activatedAt: null,
            replacedAt: null,
            updatedAt: { lte: new Date(now.getTime() - cleanupGraceMs) },
          },
          {
            status: "PENDING",
            selectionRevision: null,
            cleanupBlocked: false,
            claimToken: null,
            activatedAt: null,
            replacedAt: null,
            updatedAt: { lte: new Date(now.getTime() - cleanupGraceMs) },
          },
        ],
      },
      select: { id: true, mediaAssetId: true, updatedAt: true },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: limit,
    });
    return versions.map(
      ({ id: mediaAssetVersionId, mediaAssetId, updatedAt }) => ({
        mediaAssetId,
        mediaAssetVersionId,
        cursor: { id: mediaAssetVersionId, updatedAt },
      }),
    );
  });
}
