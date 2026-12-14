import { supersedeCoverJob } from "@townhawll/db/cover-media";
import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import { lockVerifiedAccount } from "@townhawll/auth/account-enforcement";
import { randomUUID } from "node:crypto";
import { requireUser, requireVerifiedUser } from "@townhawll/auth/guards";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { unblockedUserWhere } from "@townhawll/db/user-blocking";
import { z } from "zod";

import { canonicalIdSchema } from "./contracts.ts";

export const maxCollectionsPerOwner = 50;

const visibility = z.enum(["PUBLIC", "PRIVATE", "UNLISTED"]);
const details = {
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).nullable().optional(),
};
export const createCollectionSchema = z.strictObject({
  ...details,
  visibility: visibility.default("PRIVATE"),
});
export const updateCollectionSchema = z
  .strictObject({ ...details, visibility })
  .partial()
  .extend({ id: canonicalIdSchema })
  .refine(
    (input) =>
      input.name !== undefined ||
      input.description !== undefined ||
      input.visibility !== undefined,
    "Provide at least one collection change.",
  );
export const collectionLookupSchema = z.union([
  z.strictObject({ id: canonicalIdSchema }),
  z.strictObject({ slug: z.uuid() }),
]);
export const listOwnCollectionsSchema = z.strictObject({
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(50).default(20),
});

export type CreateCollectionInput = z.input<typeof createCollectionSchema>;
export type UpdateCollectionInput = z.input<typeof updateCollectionSchema>;
export type CollectionLookup = z.input<typeof collectionLookupSchema>;
export type ListOwnCollectionsInput = z.input<typeof listOwnCollectionsSchema>;

export class CollectionOperationError extends Error {
  override name = "CollectionOperationError";

  constructor(
    readonly code: "LIMIT_REACHED" | "NOT_FOUND",
    message: string,
  ) {
    super(message);
  }
}

export type CollectionSession = Parameters<typeof requireUser>[0];
type Session = CollectionSession;
export const eligibleCollectionOwners = publicAccountWhere;
export const availableCollectionWhere = (viewerId?: string | null) =>
  ({
    source: "COMMUNITY",
    deletedAt: null,
    moderationHiddenAt: null,
    owner: { ...eligibleCollectionOwners(), ...unblockedUserWhere(viewerId) },
  }) satisfies Prisma.CollectionWhereInput;
export const publishedEditorialCollectionWhere = {
  source: "EDITORIAL",
  deletedAt: null,
  publishedAt: { not: null },
} satisfies Prisma.CollectionWhereInput;
export const publicCommunityCollectionWhere = (viewerId?: string | null) =>
  ({
    ...availableCollectionWhere(viewerId),
    visibility: "PUBLIC",
  }) satisfies Prisma.CollectionWhereInput;
export const publicCollectionWhere = (viewerId?: string | null) =>
  ({
    OR: [
      publicCommunityCollectionWhere(viewerId),
      publishedEditorialCollectionWhere,
    ],
  }) satisfies Prisma.CollectionWhereInput;
export const shareableCollectionWhere = (viewerId?: string | null) =>
  ({
    OR: [
      {
        ...availableCollectionWhere(viewerId),
        visibility: { in: ["PUBLIC", "UNLISTED"] },
      },
      publishedEditorialCollectionWhere,
    ],
  }) satisfies Prisma.CollectionWhereInput;
const collectionSelect = {
  id: true,
  ownerId: true,
  name: true,
  slug: true,
  description: true,
  visibility: true,
  coverObjectKey: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CollectionSelect;

function toCollection(
  row: Prisma.CollectionGetPayload<{ select: typeof collectionSelect }>,
) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export type CollectionRecord = ReturnType<typeof toCollection>;

export function withCollectionOwner<T>(
  db: PrismaClient,
  session: Session,
  write: (
    tx: Prisma.TransactionClient,
    ownerId: string,
    status: "ACTIVE" | "RESTRICTED",
  ) => Promise<T>,
) {
  const { id } = requireVerifiedUser(session);
  return db.$transaction(
    async (tx) => {
      return write(tx, id, await lockVerifiedAccount(tx, id, "legacy-cleanup"));
    },
    { isolationLevel: "ReadCommitted" },
  );
}

export function collectionNotFound() {
  return new CollectionOperationError("NOT_FOUND", "Collection unavailable.");
}

export function createCollection(
  db: PrismaClient,
  session: Session,
  input: CreateCollectionInput,
) {
  return withCollectionOwner(db, session, async (tx, ownerId) => {
    const parsed = createCollectionSchema.parse(input);
    const count = await tx.collection.count({
      where: { ownerId, deletedAt: null },
    });
    if (count >= maxCollectionsPerOwner) {
      throw new CollectionOperationError(
        "LIMIT_REACHED",
        `You can have up to ${maxCollectionsPerOwner} collections.`,
      );
    }
    return toCollection(
      await tx.collection.create({
        data: {
          ...parsed,
          ownerId,
          slug: randomUUID(),
          description: parsed.description || null,
        },
        select: collectionSelect,
      }),
    );
  });
}

export function updateCollection(
  db: PrismaClient,
  session: Session,
  input: UpdateCollectionInput,
) {
  return withCollectionOwner(db, session, async (tx, ownerId) => {
    const { id, name, description, visibility } =
      updateCollectionSchema.parse(input);
    const [row] = await tx.collection.updateManyAndReturn({
      where: { id, ownerId, deletedAt: null, moderationHiddenAt: null },
      data: {
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description: description || null }),
        ...(visibility !== undefined && { visibility }),
      },
      select: collectionSelect,
    });
    if (!row) throw collectionNotFound();
    return toCollection(row);
  });
}

export function deleteCollection(
  db: PrismaClient,
  session: Session,
  id: string,
) {
  return withCollectionOwner(db, session, async (tx, ownerId) => {
    const collectionId = canonicalIdSchema.parse(id);
    const { count } = await tx.collection.updateMany({
      where: { id: collectionId, ownerId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (!count) throw collectionNotFound();
    await supersedeCoverJob(tx, {
      scope: "collections",
      ownerId: collectionId,
    });
    return { id: collectionId };
  });
}

export function readableCollectionWhere(
  lookup: CollectionLookup,
  session: Session,
) {
  const where = collectionLookupSchema.parse(lookup);
  const viewerId = collectionViewerId(session);
  return {
    ...where,
    OR: [
      ...shareableCollectionWhere(viewerId).OR,
      ...(viewerId
        ? [{ ...availableCollectionWhere(), ownerId: viewerId }]
        : []),
    ],
  } satisfies Prisma.CollectionWhereInput;
}

export function collectionViewerId(session: Session) {
  const user = session?.user;
  return user?.status === "ACTIVE" || user?.status === "RESTRICTED"
    ? user.id
    : null;
}

export async function getCollection(
  db: Pick<PrismaClient, "collection">,
  lookup: CollectionLookup,
  session: Session = null,
) {
  const row = await db.collection.findFirst({
    where: readableCollectionWhere(lookup, session),
    select: collectionSelect,
  });
  return row ? toCollection(row) : null;
}

export async function requireOwnedCollection(
  tx: Prisma.TransactionClient,
  id: string,
  ownerId: string,
) {
  await tx.$queryRaw`SELECT id FROM collections WHERE id = ${id} AND owner_id = ${ownerId} FOR NO KEY UPDATE`;
  const row = await tx.collection.findUnique({
    where: { id, ownerId, deletedAt: null, moderationHiddenAt: null },
    select: { id: true, coverObjectKey: true },
  });
  if (!row) throw collectionNotFound();
  return row;
}

export async function listOwnCollections(
  db: PrismaClient,
  session: Session,
  input: ListOwnCollectionsInput = {},
) {
  const { id: ownerId } = requireUser(session);
  const { page, pageSize } = listOwnCollectionsSchema.parse(input);
  const where = { ...availableCollectionWhere(), ownerId };
  const [total, rows] = await db.$transaction(
    [
      db.collection.count({ where }),
      db.collection.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: collectionSelect,
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  return { items: rows.map(toCollection), total, page, pageSize };
}
