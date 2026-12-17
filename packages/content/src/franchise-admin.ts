import {
  lockCoverOwner,
  scheduleCoverDisposal,
  supersedeCoverJob,
} from "@townhawll/db/cover-media";
import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { Prisma, type PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";

import { canonicalIdSchema as id } from "./contracts.ts";
import {
  createManualCatalogueFranchise,
  findCatalogueFranchiseByName,
} from "./editorial/franchise-discovery.ts";
import { getFranchiseCoverUrl } from "./franchise-covers.ts";
import {
  franchiseMemberOrder,
  touchFranchises,
} from "./franchise-membership.ts";
import {
  cardSelect,
  publicCatalogueVisibility,
  toCard,
} from "./public-catalogue.ts";
import { matchingTitles, textMatch } from "./public-discovery.ts";
import { lockTaxonomy } from "./taxonomy/repository.ts";

export const franchiseTypeSchema = z.enum([
  "FRANCHISE",
  "SERIES",
  "SHARED_UNIVERSE",
]);
const details = z.strictObject({
  name: z.string().trim().min(1).max(150),
  description: z.string().trim().max(2000).default(""),
  type: franchiseTypeSchema,
});
const revision = z.iso.datetime({ precision: 3 });
const uniqueTitles = (max: number) =>
  z
    .array(id)
    .min(1)
    .max(max)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Select each title only once.",
    );
const mutation = z.discriminatedUnion("action", [
  details.extend({ action: z.literal("edit"), revision }),
  z.strictObject({
    action: z.literal("add"),
    revision,
    titleIds: uniqueTitles(100),
  }),
  z.strictObject({
    action: z.literal("remove"),
    revision,
    titleId: id,
    confirmed: z.literal(true),
  }),
  z.strictObject({
    action: z.literal("reorder"),
    revision,
    titleIds: uniqueTitles(5000),
  }),
  z.strictObject({
    action: z.enum(["archive", "restore", "delete"]),
    revision,
    confirmed: z.literal(true),
  }),
]);
const sorted = z.enum(["name", "name-desc", "updated", "titles"]);
const listInput = z.strictObject({
  query: z.string().trim().max(150).default(""),
  type: franchiseTypeSchema.optional(),
  archived: z.boolean().default(false),
  sort: sorted.default("name"),
  page: z.number().int().min(1).max(100_000).default(1),
});
const orders = {
  name: { name: "asc" },
  "name-desc": { name: "desc" },
  updated: { updatedAt: "desc" },
  titles: { titles: { _count: "desc" } },
} as const satisfies Record<
  z.infer<typeof sorted>,
  Prisma.FranchiseOrderByWithRelationInput
>;

export class FranchiseManagementError extends Error {
  override name = "FranchiseManagementError";
}

const memberTitleSelect = {
  ...cardSelect,
  publicationStatus: true,
  reviewStatus: true,
  deletedAt: true,
} satisfies Prisma.TitleSelect;

function memberTitle(
  row: Prisma.TitleGetPayload<{ select: typeof memberTitleSelect }>,
) {
  return {
    ...toCard(row),
    publicationStatus: row.deletedAt
      ? ("DELETED" as const)
      : row.publicationStatus,
    releaseDate: row.primaryReleaseDate?.toISOString().slice(0, 10) ?? null,
  };
}
export type FranchiseMemberTitle = ReturnType<typeof memberTitle>;

export function createFranchiseAdmin(injectedDb?: PrismaClient) {
  const database = async () => injectedDb ?? (await import("@townhawll/db")).db;
  return {
    async list(staff: StaffContext, input: z.input<typeof listInput>) {
      requirePermission(staff.roles, PERMISSION.CONTENT_READ);
      const {
        query,
        type,
        archived,
        sort,
        page: requested,
      } = listInput.parse(input);
      const where = {
        archivedAt: archived ? { not: null } : null,
        ...(query && { name: textMatch(query) }),
        ...(type && { type }),
      } satisfies Prisma.FranchiseWhereInput;
      const pageSize = 24;
      const db = await database();
      return db.$transaction(
        async (tx) => {
          const total = await tx.franchise.count({ where });
          const page = Math.min(
            requested,
            Math.max(1, Math.ceil(total / pageSize)),
          );
          const items = await tx.franchise.findMany({
            where,
            orderBy: [orders[sort], { id: "asc" }],
            skip: (page - 1) * pageSize,
            take: pageSize,
            select: {
              id: true,
              name: true,
              type: true,
              updatedAt: true,
              archivedAt: true,
              _count: { select: { titles: true } },
              coverObjectKey: true,
            },
          });
          return {
            total,
            page,
            pageSize,
            items: items.map(({ coverObjectKey, ...item }) => ({
              ...item,
              coverUrl: getFranchiseCoverUrl(
                { id: item.id, coverObjectKey },
                true,
              ),
            })),
          };
        },
        { isolationLevel: "RepeatableRead" },
      );
    },

    async get(staff: StaffContext, rawId: string) {
      requirePermission(staff.roles, PERMISSION.CONTENT_READ);
      const franchiseId = id.parse(rawId);
      const db = await database();
      return db.$transaction(
        async (tx) => {
          const row = await tx.franchise.findUnique({
            where: { id: franchiseId },
            include: {
              _count: { select: { mappings: true } },
              titles: {
                orderBy: franchiseMemberOrder,
                select: { title: { select: memberTitleSelect } },
              },
            },
          });
          if (!row) return null;
          const {
            titles,
            updatedAt,
            archivedAt,
            coverObjectKey,
            _count,
            ...details
          } = row;
          return {
            ...details,
            coverUrl: getFranchiseCoverUrl(
              { id: row.id, coverObjectKey },
              true,
            ),
            revision: updatedAt.toISOString(),
            archived: archivedAt !== null,
            canChangeType: _count.mappings === 0,
            hasPublicPage:
              !archivedAt &&
              titles.some(
                ({ title }) =>
                  !title.deletedAt &&
                  title.publicationStatus ===
                    publicCatalogueVisibility.publicationStatus &&
                  title.reviewStatus === publicCatalogueVisibility.reviewStatus,
              ),
            titles: titles.map(({ title }) => memberTitle(title)),
          };
        },
        { isolationLevel: "RepeatableRead" },
      );
    },

    async searchTitles(staff: StaffContext, rawId: string, rawQuery: string) {
      requirePermission(staff.roles, PERMISSION.CONTENT_UPDATE);
      const franchiseId = id.parse(rawId);
      const query = z.string().trim().min(2).max(150).parse(rawQuery);
      const db = await database();
      const rows = await db.title.findMany({
        where: {
          deletedAt: null,
          ...matchingTitles(query),
          franchises: { none: { franchiseId } },
        },
        orderBy: [{ title: "asc" }, { id: "asc" }],
        take: 25,
        select: memberTitleSelect,
      });
      return rows.map(memberTitle);
    },

    async create(staff: StaffContext, input: unknown, requestId: string) {
      requirePermission(staff.roles, PERMISSION.CONTENT_CREATE);
      const { name, type, description } = details.parse(input);
      const db = await database();
      return db.$transaction(async (tx) => {
        await lockTaxonomy(tx);
        const row = await createManualCatalogueFranchise(tx, { name, type });
        if (!row)
          throw new FranchiseManagementError(
            "A franchise with that name already exists.",
          );
        if (description)
          await tx.franchise.update({
            where: { id: row.id },
            data: { description },
          });
        await appendAuditEvent(tx, {
          action: "catalogue.franchise.created",
          targetType: "franchise",
          targetId: row.id,
          actorId: staff.userId,
          actorRoles: [...staff.roles],
          requestId,
          result: "SUCCESS",
          changes: {
            franchise: {
              type: { before: null, after: type },
              descriptionChanged: Boolean(description),
            },
          },
        });
        return row;
      });
    },

    async mutate(
      staff: StaffContext,
      rawId: string,
      input: unknown,
      requestId: string,
    ) {
      const change = mutation.parse(input);
      const lifecycle =
        change.action === "archive" ||
        change.action === "restore" ||
        change.action === "delete";
      requirePermission(
        staff.roles,
        lifecycle ? PERMISSION.CONTENT_DELETE : PERMISSION.CONTENT_UPDATE,
      );
      const franchiseId = id.parse(rawId);
      const db = await database();

      return db.$transaction(async (tx) => {
        await lockTaxonomy(tx);
        const coverOwner = {
          scope: "franchises" as const,
          ownerId: franchiseId,
        };
        await lockCoverOwner(tx, coverOwner);
        const row = await tx.franchise.findUnique({
          where: { id: franchiseId },
        });
        if (!row) throw new FranchiseManagementError("Franchise not found.");
        if (row.updatedAt.toISOString() !== change.revision)
          throw new FranchiseManagementError(
            "This franchise changed. Reload its details before saving.",
          );
        if (
          row.archivedAt &&
          change.action !== "restore" &&
          change.action !== "delete"
        )
          throw new FranchiseManagementError(
            "Restore this franchise before managing it.",
          );
        if (change.action === "restore" && !row.archivedAt)
          throw new FranchiseManagementError(
            "This franchise is already active.",
          );

        const members = await tx.titleFranchise.findMany({
          where: { franchiseId },
          orderBy: franchiseMemberOrder,
          select: { titleId: true },
        });
        const ids = members.map(({ titleId }) => titleId);
        if (change.action === "delete") {
          await supersedeCoverJob(tx, coverOwner);
          await scheduleCoverDisposal(tx, coverOwner, row.coverObjectKey);
          if (ids.length) await touchMemberTitles(tx, ids);
          await tx.titleFranchise.deleteMany({ where: { franchiseId } });
          const { count: providerMappingCount } =
            await tx.franchiseProviderMapping.deleteMany({
              where: { franchiseId },
            });
          await tx.franchise.delete({ where: { id: franchiseId } });
          await appendAuditEvent(tx, {
            action: "catalogue.franchise.delete",
            targetType: "franchise",
            targetId: franchiseId,
            actorId: staff.userId,
            actorRoles: [...staff.roles],
            requestId,
            result: "SUCCESS",
            changes: {
              franchise: {
                titleCount: ids.length,
                providerMappingCount,
                ...(row.coverObjectKey && { hasCover: false }),
              },
            },
          });
          return { deleted: true } as const;
        }
        const current = new Set(ids);
        let auditChanges: Parameters<typeof appendAuditEvent>[1]["changes"] = {
          franchise: { titleCount: ids.length },
        };
        if (change.action === "edit") {
          const { name, description, type } = change;
          if (
            type !== row.type &&
            (await tx.franchiseProviderMapping.count({
              where: { franchiseId },
            })) > 0
          )
            throw new FranchiseManagementError(
              "The relationship type is fixed by its provider mapping.",
            );
          if (
            name !== row.name &&
            (await findCatalogueFranchiseByName(tx, name, {
              excludeId: franchiseId,
            }))
          )
            throw new FranchiseManagementError(
              "A franchise with that name already exists.",
            );
          await tx.franchise.update({
            where: { id: franchiseId },
            data: {
              name,
              description: description || null,
              type,
              updatedAt: row.updatedAt,
            },
          });
          auditChanges = {
            franchise: {
              nameChanged: name !== row.name,
              descriptionChanged: (description || null) !== row.description,
              type: { before: row.type, after: type },
            },
          };
        } else if (change.action === "archive" || change.action === "restore") {
          if (change.action === "archive")
            await supersedeCoverJob(tx, coverOwner);
          await tx.franchise.update({
            where: { id: franchiseId },
            data: {
              archivedAt: change.action === "archive" ? new Date() : null,
              updatedAt: row.updatedAt,
            },
          });
        } else if (change.action === "remove") {
          if (!current.has(change.titleId))
            throw new FranchiseManagementError(
              "This title is no longer in the franchise.",
            );
          await touchMemberTitles(tx, [change.titleId]);
          await tx.titleFranchise.delete({
            where: {
              titleId_franchiseId: { titleId: change.titleId, franchiseId },
            },
          });
          auditChanges = {
            franchise: {
              titleCount: ids.length - 1,
              titleIds: [change.titleId],
            },
          };
        } else if (change.action === "add") {
          const added = change.titleIds.filter(
            (titleId) => !current.has(titleId),
          );
          if (!added.length) return;
          await tx.$queryRaw`SELECT id FROM titles WHERE id IN (${Prisma.join(added)}) ORDER BY id FOR UPDATE`;
          if (
            (await tx.title.count({
              where: { id: { in: added }, deletedAt: null },
            })) !== added.length
          )
            throw new FranchiseManagementError(
              "One or more titles are no longer available.",
            );
          await tx.titleFranchise.createMany({
            data: added.map((titleId) => ({ titleId, franchiseId })),
          });
          await setPositions(tx, franchiseId, [...ids, ...added]);
          await touchMemberTitles(tx, added);
          auditChanges = {
            franchise: {
              titleCount: ids.length + added.length,
              titleIds: added,
            },
          };
        } else if (change.action === "reorder") {
          if (
            change.titleIds.length !== ids.length ||
            change.titleIds.some((titleId) => !current.has(titleId))
          )
            throw new FranchiseManagementError(
              "The order must contain every current title exactly once.",
            );
          await setPositions(tx, franchiseId, change.titleIds);
        }
        await touchFranchises(tx, [franchiseId]);
        await appendAuditEvent(tx, {
          action: `catalogue.franchise.${change.action}`,
          targetType: "franchise",
          targetId: franchiseId,
          actorId: staff.userId,
          actorRoles: [...staff.roles],
          requestId,
          result: "SUCCESS",
          changes: auditChanges,
        });
      });
    },
  };
}

export const franchiseAdmin = createFranchiseAdmin();

/** Membership edits must invalidate revisions held by open canonical title editors. */
async function touchMemberTitles(tx: Prisma.TransactionClient, ids: string[]) {
  await tx.$executeRaw`
    UPDATE titles SET updated_at = GREATEST(clock_timestamp(), updated_at + INTERVAL '1 millisecond')
    WHERE id IN (${Prisma.join(ids)})
  `;
}

async function setPositions(
  tx: Prisma.TransactionClient,
  franchiseId: string,
  ids: readonly string[],
) {
  await tx.$executeRaw`
    UPDATE title_franchises AS membership SET position = ordered.position::integer
    FROM unnest(ARRAY[${Prisma.join(ids)}]::text[]) WITH ORDINALITY AS ordered(title_id, position)
    WHERE membership.franchise_id = ${franchiseId} AND membership.title_id = ordered.title_id
      AND membership.position IS DISTINCT FROM ordered.position::integer
  `;
}
