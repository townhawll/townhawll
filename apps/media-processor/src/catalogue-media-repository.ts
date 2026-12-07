import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";

import type {
  CatalogueMediaRequest,
  validateCatalogueMediaRequest,
} from "./catalogue-media-request.js";
import { processingProfiles } from "./profiles.js";

export type MediaDb = Pick<PrismaClient, "$transaction">;
type Tx = Prisma.TransactionClient;
type Source = Extract<
  ReturnType<typeof validateCatalogueMediaRequest>,
  { ok: true }
>;
export type VariantMetadata = {
  type: Prisma.MediaVariantCreateManyInput["type"];
  objectKey: string;
  width: number;
  height: number;
  mimeType: string;
  byteSize: number;
  contentHash: string;
};
export type MediaFailure = Readonly<{
  stage: string;
  code: string;
  retryable: boolean;
}>;

export class MediaPersistenceError extends Error {
  readonly code:
    | "OWNER_NOT_FOUND"
    | "OPERATION_NOT_FOUND"
    | "PRIVATE_MEDIA_NOT_SUPPORTED"
    | "OPERATION_CONFLICT"
    | "VARIANT_CONFLICT"
    | "CLAIM_LOST";
  constructor(code: MediaPersistenceError["code"]) {
    super(code);
    this.code = code;
  }
}

const claimDurationMs = 5 * 60_000;
const withVariants = { variants: { orderBy: { type: "asc" } } } as const;

export async function databaseTime(tx: Tx) {
  const [row] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  return row!.now;
}

export function reserveAndClaimMediaVersion(
  db: MediaDb,
  request: CatalogueMediaRequest,
  source: Source,
  existingAssetId?: string,
) {
  const {
    ownerId,
    ownerType,
    purpose,
    operationId,
    profile,
    profileVersion,
    sourceUrl,
  } = request;
  return db.$transaction(async (tx) => {
    const owner =
      ownerType === "TITLE"
        ? await tx.title.findFirst({
            where: { id: ownerId, deletedAt: null },
            select: { id: true },
          })
        : ownerType === "SEASON"
          ? await tx.season.findFirst({
              where: { id: ownerId, series: { deletedAt: null } },
              select: { id: true },
            })
          : await tx.person.findUnique({
              where: { id: ownerId },
              select: { id: true },
            });
    if (!owner) throw new MediaPersistenceError("OWNER_NOT_FOUND");

    const slot =
      ownerType === "TITLE"
        ? { titleId: ownerId }
        : ownerType === "SEASON"
          ? { seasonId: ownerId }
          : { personId: ownerId };
    if (!existingAssetId)
      await tx.mediaAsset.createMany({
        data: [
          {
            ...slot,
            purpose,
            provider: source.provider,
            sourceType: source.sourceType,
            providerSourceUrl: sourceUrl,
          },
        ],
        skipDuplicates: true,
      });
    const asset = await tx.mediaAsset.findFirst({
      where: {
        ...slot,
        purpose,
        ...(existingAssetId && { id: existingAssetId }),
      },
      select: { id: true, visibility: true },
    });
    if (!asset) throw new MediaPersistenceError("OPERATION_NOT_FOUND");
    if (asset.visibility !== "PUBLIC")
      throw new MediaPersistenceError("PRIVATE_MEDIA_NOT_SUPPORTED");
    // The operation UUID doubles as the version primary key. The source and slot
    // check below prevents an operation ID from being reused for different work.
    if (!existingAssetId)
      await tx.mediaAssetVersion.createMany({
        data: [
          {
            id: operationId,
            mediaAssetId: asset.id,
            processingProfile: profile,
            processingVersion: profileVersion,
            providerSourceUrl: sourceUrl,
          },
        ],
        skipDuplicates: true,
      });
    function readVersion() {
      return tx.mediaAssetVersion.findUnique({
        where: { id: operationId },
        include: withVariants,
      });
    }
    const version = await readVersion();
    if (!version) throw new MediaPersistenceError("OPERATION_NOT_FOUND");
    if (
      version.mediaAssetId !== asset.id ||
      version.processingProfile !== profile ||
      version.processingVersion !== profileVersion ||
      version.providerSourceUrl !== sourceUrl
    )
      throw new MediaPersistenceError("OPERATION_CONFLICT");

    const now = await databaseTime(tx);
    const token = randomUUID();
    const claimed = await tx.mediaAssetVersion.updateMany({
      where: {
        id: version.id,
        OR: [
          { status: "PENDING" },
          { status: "FAILED", failureRetryable: true },
          { status: "PROCESSING", claimExpiresAt: { lte: now } },
        ],
      },
      data: {
        status: "PROCESSING",
        claimToken: token,
        claimExpiresAt: new Date(now.getTime() + claimDurationMs),
        ...(version.status === "PROCESSING" && { cleanupBlocked: true }),
      },
    });
    if (claimed.count === 1) return { version, token };
    const latest = await readVersion();
    if (!latest) throw new MediaPersistenceError("OPERATION_NOT_FOUND");
    return { version: latest, token: null };
  });
}

export function finalizeMediaVersion(
  db: MediaDb,
  input: {
    id: string;
    token: string;
    profile: CatalogueMediaRequest["profile"];
    variants: readonly VariantMetadata[];
    sourceByteSize?: number;
    sourceDimensions?: { width: number; height: number };
    failure?: MediaFailure;
    cleanupBlocked?: boolean;
  },
) {
  return db.$transaction(async (tx) => {
    const { id, token, profile, failure, sourceByteSize, variants } = input;
    const now = await databaseTime(tx);
    // This conditional write locks the row and fences expired executions. Both
    // the state change and all variant writes roll back if any check fails.
    const finalized = await tx.mediaAssetVersion.updateMany({
      where: {
        id,
        status: "PROCESSING",
        claimToken: token,
        claimExpiresAt: { gt: now },
      },
      data: {
        status: failure ? "FAILED" : "READY",
        claimToken: null,
        claimExpiresAt: null,
        failureStage: failure?.stage ?? null,
        failureMessage: failure?.code ?? null,
        failureRetryable: failure?.retryable ?? null,
        ...(input.cleanupBlocked && { cleanupBlocked: true }),
        ...(sourceByteSize !== undefined && {
          sourceByteSize: BigInt(sourceByteSize),
        }),
        ...(input.sourceDimensions && {
          sourceWidth: input.sourceDimensions.width,
          sourceHeight: input.sourceDimensions.height,
        }),
      },
    });
    if (!finalized.count) throw new MediaPersistenceError("CLAIM_LOST");

    const required = new Set<VariantMetadata["type"]>(
      processingProfiles[profile].variants.map(({ type }) => type),
    );
    const types = new Set(variants.map(({ type }) => type));
    if (
      types.size !== variants.length ||
      [...types].some((type) => !required.has(type)) ||
      (!failure && types.size !== required.size)
    )
      throw new MediaPersistenceError("VARIANT_CONFLICT");

    const previous = await tx.mediaVariant.findMany({
      where: { versionId: id },
    });
    for (const variant of variants) {
      const existing = previous.find(({ type }) => type === variant.type);
      const byteSize = BigInt(variant.byteSize);
      if (!existing) {
        await tx.mediaVariant.create({
          data: { ...variant, versionId: id, byteSize },
        });
      } else if (
        existing.objectKey !== variant.objectKey ||
        existing.width !== variant.width ||
        existing.height !== variant.height ||
        existing.mimeType !== variant.mimeType ||
        existing.byteSize !== byteSize ||
        existing.contentHash !== variant.contentHash
      ) {
        throw new MediaPersistenceError("VARIANT_CONFLICT");
      }
    }
    return tx.mediaAssetVersion.findUniqueOrThrow({
      where: { id },
      include: withVariants,
    });
  });
}
