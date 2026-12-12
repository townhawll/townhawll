import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import { requireUser } from "@townhawll/auth/guards";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";

import {
  CollectionOperationError,
  collectionViewerId,
  listOwnCollectionsSchema,
  maxCollectionsPerOwner,
  readableCollectionWhere,
  requireOwnedCollection,
  withCollectionOwner,
  type CollectionLookup,
  type CollectionSession,
} from "./collections.ts";
import { canonicalIdSchema } from "./contracts.ts";
import {
  cardSelect,
  publicCatalogueVisibility,
  toCard,
} from "./public-catalogue.ts";

export const maxCollectionItems = 200;
const collectionItemPageSchema = listOwnCollectionsSchema.extend({
  pageSize: z.number().int().min(1).max(maxCollectionItems).default(20),
});

export const collectionItemSchema = z.strictObject({
  collectionId: canonicalIdSchema,
  titleId: canonicalIdSchema,
});
const itemOrder = z.strictObject({
  collectionId: canonicalIdSchema,
  titleIds: z.array(canonicalIdSchema).max(maxCollectionItems),
});
export const addCollectionItemsSchema = itemOrder.extend({
  titleIds: itemOrder.shape.titleIds.min(1),
});
export const reorderCollectionItemsSchema = itemOrder.refine(
  ({ titleIds }) => new Set(titleIds).size === titleIds.length,
  "Each title in the order must be unique.",
);

type Tx = Prisma.TransactionClient;
type Item = { titleId: string; position: number; createdAt: Date };

export class CollectionItemError extends Error {
  override name = "CollectionItemError";
  constructor(
    readonly code: "TITLE_UNAVAILABLE" | "INVALID_ORDER",
    message: string,
  ) {
    super(message);
  }
}

function readOrderedItems(tx: Tx, collectionId: string) {
  return tx.collectionItem.findMany({
    where: { collectionId },
    orderBy: { position: "asc" },
    select: { titleId: true, position: true, createdAt: true },
  });
}

// Rebuild bounded slots inside the owner transaction to avoid temporary
// collisions with the immediate unique position constraint.
async function writeOrder(
  tx: Tx,
  collectionId: string,
  items: readonly Item[],
) {
  await tx.collectionItem.deleteMany({ where: { collectionId } });
  await tx.collectionItem.createMany({
    data: items.map(({ titleId, createdAt }, position) => ({
      collectionId,
      titleId,
      position,
      createdAt,
    })),
  });
}

async function touch(tx: Tx, id: string) {
  await tx.collection.update({
    where: { id },
    data: { updatedAt: new Date() },
  });
}

export function addCollectionItem(
  db: PrismaClient,
  session: CollectionSession,
  input: z.input<typeof collectionItemSchema>,
) {
  const { collectionId, titleId } = collectionItemSchema.parse(input);
  return addCollectionItems(db, session, { collectionId, titleIds: [titleId] });
}

export function addCollectionItems(
  db: PrismaClient,
  session: CollectionSession,
  input: z.input<typeof addCollectionItemsSchema>,
) {
  const parsed = addCollectionItemsSchema.parse(input);
  return withCollectionOwner(db, session, async (tx, ownerId) => {
    await requireOwnedCollection(tx, parsed.collectionId, ownerId);
    return addCollectionItemsInTransaction(tx, parsed);
  });
}

export async function addCollectionItemsInTransaction(
  tx: Tx,
  { collectionId, titleIds }: z.output<typeof addCollectionItemsSchema>,
) {
  const items = await readOrderedItems(tx, collectionId);
  const existing = new Set(items.map(({ titleId }) => titleId));
  const addedTitleIds = [...new Set(titleIds)].filter(
    (id) => !existing.has(id),
  );
  if (addedTitleIds.length === 0) return { addedTitleIds };
  if (items.length + addedTitleIds.length > maxCollectionItems)
    throw new CollectionOperationError(
      "LIMIT_REACHED",
      "A collection can contain up to 200 titles.",
    );

  // The catalogue editor takes an incompatible lock when changing visibility.
  await tx.$queryRaw`SELECT id FROM titles WHERE id = ANY(${addedTitleIds}::text[]) ORDER BY id FOR SHARE`;
  const available = await tx.title.count({
    where: { ...publicCatalogueVisibility, id: { in: addedTitleIds } },
  });
  if (available !== addedTitleIds.length)
    throw new CollectionItemError(
      "TITLE_UNAVAILABLE",
      "One or more titles are unavailable.",
    );

  let nextPosition = (items.at(-1)?.position ?? -1) + 1;
  // A hard catalogue deletion can leave gaps through the foreign key cascade.
  if (nextPosition + addedTitleIds.length > maxCollectionItems) {
    await writeOrder(tx, collectionId, items);
    nextPosition = items.length;
  }
  await tx.collectionItem.createMany({
    data: addedTitleIds.map((titleId, index) => ({
      collectionId,
      titleId,
      position: nextPosition + index,
    })),
  });
  await touch(tx, collectionId);
  return { addedTitleIds };
}

export function removeCollectionItem(
  db: PrismaClient,
  session: CollectionSession,
  input: z.input<typeof collectionItemSchema>,
) {
  const parsed = collectionItemSchema.parse(input);
  return withCollectionOwner(db, session, async (tx, ownerId) => {
    await requireOwnedCollection(tx, parsed.collectionId, ownerId);
    return removeCollectionItemInTransaction(tx, parsed);
  });
}

export async function removeCollectionItemInTransaction(
  tx: Tx,
  { collectionId, titleId }: z.output<typeof collectionItemSchema>,
) {
  const items = await readOrderedItems(tx, collectionId);
  const remaining = items.filter((item) => item.titleId !== titleId);
  if (remaining.length === items.length) return { removed: false };
  await writeOrder(tx, collectionId, remaining);
  await touch(tx, collectionId);
  return { removed: true };
}

export function reorderCollectionItems(
  db: PrismaClient,
  session: CollectionSession,
  input: z.input<typeof reorderCollectionItemsSchema>,
) {
  const parsed = reorderCollectionItemsSchema.parse(input);
  return withCollectionOwner(db, session, async (tx, ownerId) => {
    await requireOwnedCollection(tx, parsed.collectionId, ownerId);
    return reorderCollectionItemsInTransaction(tx, parsed);
  });
}

export async function reorderCollectionItemsInTransaction(
  tx: Tx,
  { collectionId, titleIds }: z.output<typeof reorderCollectionItemsSchema>,
) {
  const items = await readOrderedItems(tx, collectionId);
  const current = await tx.collectionItem.findMany({
    where: { collectionId, title: publicCatalogueVisibility },
    select: { titleId: true },
  });
  const visible = new Set(current.map(({ titleId }) => titleId));
  if (
    titleIds.length !== visible.size ||
    titleIds.some((id) => !visible.has(id))
  )
    throw new CollectionItemError(
      "INVALID_ORDER",
      "The order must include each available title in this collection.",
    );

  // Unavailable members retain their relative slots and never need to be sent by the client.
  const byTitle = new Map(items.map((item) => [item.titleId, item]));
  let index = 0;
  const ordered = items.map((item) =>
    visible.has(item.titleId) ? byTitle.get(titleIds[index++]!)! : item,
  );
  const changed = ordered.some((item, position) => item !== items[position]);
  if (changed) {
    await writeOrder(tx, collectionId, ordered);
    await touch(tx, collectionId);
  }
  return { changed };
}

export async function listCollectionItems(
  db: PrismaClient,
  lookup: CollectionLookup,
  session: CollectionSession = null,
  input: z.input<typeof collectionItemPageSchema> = {},
) {
  const { page, pageSize } = collectionItemPageSchema.parse(input);
  const collection = readableCollectionWhere(lookup, session);
  const viewerId = collectionViewerId(session);
  return db.$transaction(
    async (tx) => {
      const row = await tx.collection.findFirst({
        where: collection,
        select: { id: true },
      });
      if (!row) return null;
      const where = { collectionId: row.id, title: publicCatalogueVisibility };
      const total = await tx.collectionItem.count({ where });
      const rows = await tx.collectionItem.findMany({
        where,
        orderBy: { position: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { createdAt: true, title: { select: cardSelect } },
      });
      const completed =
        viewerId && rows.length
          ? await tx.libraryEntry.findMany({
              where: {
                userId: viewerId,
                user: publicAccountWhere(),
                titleId: { in: rows.map(({ title }) => title.id) },
                status: { in: ["WATCHED", "COMPLETED"] },
              },
              select: { titleId: true },
            })
          : [];
      return {
        items: rows.map(({ title }) => toCard(title)),
        addedAtByTitleId: Object.fromEntries(
          rows.map(({ title, createdAt }) => [
            title.id,
            createdAt.toISOString(),
          ]),
        ),
        completedTitleIds: completed.map(({ titleId }) => titleId),
        total,
        page,
        pageSize,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function listOwnCollectionsForTitle(
  db: Pick<PrismaClient, "collection">,
  session: CollectionSession,
  titleId: string,
) {
  const { id: ownerId } = requireUser(session);
  const id = canonicalIdSchema.parse(titleId);
  const rows = await db.collection.findMany({
    where: {
      ownerId,
      moderationHiddenAt: null,
      deletedAt: null,
      owner: publicAccountWhere(),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: maxCollectionsPerOwner,
    select: {
      id: true,
      name: true,
      slug: true,
      visibility: true,
      items: {
        where: { titleId: id, title: publicCatalogueVisibility },
        select: { titleId: true },
      },
    },
  });
  return rows.map(({ items, ...collection }) => ({
    ...collection,
    containsTitle: items.length > 0,
  }));
}
