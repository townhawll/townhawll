import { supersedeCoverJob } from "@townhawll/db/cover-media";
import { readCoverProgress } from "./managed-covers.ts";
import { randomUUID } from "node:crypto";
import type { AuditEventInput } from "@townhawll/audit";
import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { Prisma } from "@townhawll/db/runtime-client";
import type { PrivateObjectStorage } from "@townhawll/storage";
import { z } from "zod";

import {
  readStoredCollectionCover,
  removeManagedCollectionCover,
  replaceManagedCollectionCover,
  type CollectionCoverUpload,
} from "./collection-covers.ts";
import {
  addCollectionItemsInTransaction,
  addCollectionItemsSchema,
  collectionItemSchema,
  removeCollectionItemInTransaction,
  reorderCollectionItemsInTransaction,
  reorderCollectionItemsSchema,
} from "./collection-items.ts";
import {
  collectionNotFound,
  createCollectionSchema,
  listOwnCollectionsSchema,
} from "./collections.ts";
import { canonicalIdSchema } from "./contracts.ts";
import {
  cardSelect,
  publicCatalogueVisibility,
  toCard,
} from "./public-catalogue.ts";
import { browsePublicCatalogue, textMatch } from "./public-discovery.ts";

const editorial = {
  source: "EDITORIAL",
  deletedAt: null,
} satisfies Prisma.CollectionWhereInput;
const details = createCollectionSchema.pick({ name: true, description: true });
const listInput = listOwnCollectionsSchema.extend({
  query: z.string().trim().max(150).optional(),
  status: z.enum(["published", "draft"]).optional(),
});
const mutation = z.discriminatedUnion("action", [
  details.extend({ action: z.literal("edit") }),
  z.strictObject({
    action: z.enum(["publish", "unpublish", "feature", "unfeature", "delete"]),
  }),
  z.strictObject({
    action: z.enum(["add", "reorder"]),
    titleIds: z.array(canonicalIdSchema).max(200),
  }),
  z.strictObject({ action: z.literal("remove"), titleId: canonicalIdSchema }),
]);

type Reason = string;
type Tx = Prisma.TransactionClient;
type Summary = NonNullable<AuditEventInput["changes"]>["editorialCollection"];

async function authorizedDatabase(staff: StaffContext) {
  requirePermission(staff.roles, PERMISSION.EDITORIAL_MANAGE);
  return (await import("@townhawll/db")).db;
}

function record(staff: StaffContext, reason: Reason) {
  const input = z.string().trim().min(1).max(500).parse(reason);
  const requestId = randomUUID();
  return (tx: Tx, id: string, action: string, changes: Summary = {}) =>
    appendAuditEvent(tx, {
      actorId: staff.userId,
      actorRoles: [...staff.roles],
      targetId: id,
      targetType: "collection",
      action: `collection.editorial.${action}`,
      reason: input,
      result: "SUCCESS",
      requestId,
      changes: { editorialCollection: changes },
    });
}

const fields = {
  id: true,
  slug: true,
  name: true,
  description: true,
  publishedAt: true,
  featured: true,
  updatedAt: true,
  coverObjectKey: true,
} satisfies Prisma.CollectionSelect;

function adminCard<T extends { id: string; coverObjectKey: string | null }>(
  row: T,
) {
  const { coverObjectKey, ...data } = row;
  return {
    ...data,
    coverUrl: coverObjectKey
      ? `/api/editorial-collections/${row.id}/cover`
      : null,
  };
}

async function lock(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM collections WHERE id = ${id} FOR UPDATE`;
  const row = await tx.collection.findUnique({
    where: { id, ...editorial },
    select: fields,
  });
  if (!row) throw collectionNotFound();
  return row;
}

export const editorialCollectionsAdmin = {
  async list(staff: StaffContext, raw: z.input<typeof listInput>) {
    const db = await authorizedDatabase(staff);
    const { query, status, page, pageSize } = listInput.parse(raw);
    const text = query && textMatch(query);
    const where = {
      ...editorial,
      ...(status && {
        publishedAt: status === "published" ? { not: null } : null,
      }),
      ...(text && { OR: [{ name: text }, { description: text }] }),
    };
    const [total, rows] = await db.$transaction(
      [
        db.collection.count({ where }),
        db.collection.findMany({
          where,
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            ...fields,
            _count: {
              select: {
                items: { where: { title: publicCatalogueVisibility } },
              },
            },
          },
        }),
      ],
      { isolationLevel: "RepeatableRead" },
    );
    return { items: rows.map(adminCard), total, page, pageSize };
  },

  async read(staff: StaffContext, rawId: string) {
    const db = await authorizedDatabase(staff);
    const id = canonicalIdSchema.parse(rawId);
    return db.$transaction(
      async (tx) => {
        const row = await tx.collection.findUnique({
          where: { id, ...editorial },
          select: {
            ...fields,
            items: {
              orderBy: { position: "asc" },
              select: { title: { select: cardSelect } },
            },
          },
        });
        if (!row) return null;
        const { items, ...collection } = row;
        const available = new Set(
          (
            await tx.collectionItem.findMany({
              where: { collectionId: id, title: publicCatalogueVisibility },
              select: { titleId: true },
            })
          ).map(({ titleId }) => titleId),
        );
        return {
          ...adminCard(collection),
          items: items.map(({ title }) => ({
            card: toCard(title),
            available: available.has(title.id),
          })),
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  },

  async searchTitles(staff: StaffContext, query: string) {
    const db = await authorizedDatabase(staff);
    const text = z.string().trim().min(2).max(150).parse(query);
    return (await browsePublicCatalogue(db, { query: text, pageSize: 12 }))
      .items;
  },

  async create(
    staff: StaffContext,
    input: z.input<typeof details>,
    reason: Reason,
  ) {
    const db = await authorizedDatabase(staff);
    const { name, description } = details.parse(input);
    const audit = record(staff, reason);
    return db.$transaction(async (tx) => {
      const row = await tx.collection.create({
        data: {
          source: "EDITORIAL",
          name,
          description: description || null,
          slug: randomUUID(),
        },
        select: { id: true, slug: true },
      });
      await audit(tx, row.id, "create");
      return row;
    });
  },

  async mutate(
    staff: StaffContext,
    rawId: string,
    input: unknown,
    reason: Reason,
  ) {
    const db = await authorizedDatabase(staff);
    const id = canonicalIdSchema.parse(rawId);
    const command = mutation.parse(input);
    const audit = record(staff, reason);
    return db.$transaction(async (tx) => {
      const row = await lock(tx, id);
      let data: Prisma.CollectionUpdateInput;
      let summary: Summary = {};
      switch (command.action) {
        case "add": {
          const { addedTitleIds } = await addCollectionItemsInTransaction(
            tx,
            addCollectionItemsSchema.parse({
              collectionId: id,
              titleIds: command.titleIds,
            }),
          );
          if (addedTitleIds.length)
            await audit(tx, id, command.action, {
              titleCount: addedTitleIds.length,
            });
          return;
        }
        case "remove": {
          const { removed } = await removeCollectionItemInTransaction(
            tx,
            collectionItemSchema.parse({
              collectionId: id,
              titleId: command.titleId,
            }),
          );
          if (removed)
            await audit(tx, id, command.action, { titleId: command.titleId });
          return;
        }
        case "reorder": {
          const { changed } = await reorderCollectionItemsInTransaction(
            tx,
            reorderCollectionItemsSchema.parse({
              collectionId: id,
              titleIds: command.titleIds,
            }),
          );
          if (changed)
            await audit(tx, id, command.action, {
              titleCount: command.titleIds.length,
            });
          return;
        }
        case "edit": {
          const description = command.description || null;
          summary = {
            nameChanged: row.name !== command.name,
            descriptionChanged: row.description !== description,
          };
          if (!summary.nameChanged && !summary.descriptionChanged) return;
          data = { name: command.name, description };
          break;
        }
        case "publish":
          if (row.publishedAt) return;
          data = { publishedAt: new Date() };
          break;
        case "unpublish":
          if (!row.publishedAt) return;
          data = { publishedAt: null, featured: false };
          break;
        case "feature":
          if (!row.publishedAt)
            throw new Error("Publish the collection before featuring it.");
          if (row.featured) return;
          data = { featured: true };
          break;
        case "unfeature":
          if (!row.featured) return;
          data = { featured: false };
          break;
        case "delete":
          await supersedeCoverJob(tx, { scope: "collections", ownerId: id });
          data = { deletedAt: new Date(), publishedAt: null, featured: false };
          break;
      }
      await tx.collection.update({ where: { id }, data });
      await audit(tx, id, command.action, summary);
    });
  },

  async cover(staff: StaffContext, id: string, storage?: PrivateObjectStorage) {
    const db = await authorizedDatabase(staff);
    return readStoredCollectionCover(
      await db.collection.findUnique({
        where: { id: canonicalIdSchema.parse(id), ...editorial },
        select: { id: true, coverObjectKey: true },
      }),
      storage,
    );
  },

  async coverProgress(staff: StaffContext, id: string) {
    const db = await authorizedDatabase(staff);
    return readCoverProgress(
      "collections",
      canonicalIdSchema.parse(id),
      (id, work) => db.$transaction(async (tx) => work(tx, await lock(tx, id))),
    );
  },
  async updateCover(
    staff: StaffContext,
    input:
      CollectionCoverUpload | { collectionId: string; cancelOnly?: boolean },
    reason: Reason,
    storage?: PrivateObjectStorage,
  ) {
    const db = await authorizedDatabase(staff);
    const audit = record(staff, reason);
    const access = <T>(
      id: string,
      work: (tx: Tx, row: Awaited<ReturnType<typeof lock>>) => Promise<T>,
    ) => db.$transaction(async (tx) => work(tx, await lock(tx, id)));
    const write = (tx: Tx, id: string, hasCover: boolean) =>
      audit(tx, id, hasCover ? "replaceCover" : "removeCover", { hasCover });
    return "bytes" in input
      ? replaceManagedCollectionCover(access, input, storage, write)
      : removeManagedCollectionCover(
          access,
          input.collectionId,
          write,
          input.cancelOnly,
        );
  },
};
