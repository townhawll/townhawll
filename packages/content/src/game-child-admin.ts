import { appendAuditEvent } from "@townhawll/audit/server";
import type { GameChildDestination } from "./game-child-contracts.ts";
import { hasPermission, PERMISSION } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { z } from "zod";
import { canonicalIdSchema } from "./contracts.ts";
import {
  gameChildInputSchema,
  gameChildReferenceSchema,
  gameChildRevisionSchema,
  type GameChildInput,
} from "./game-child-contracts.ts";
import { readCatalogueRelease } from "./public-catalogue-policy.ts";
import {
  GameChildError,
  lockGameParent,
  readGameChild,
  validateGameChild,
  writeGameChild,
} from "./game-child-persistence.ts";
import type { Prisma } from "@townhawll/db/runtime-client";

type Database = typeof import("@townhawll/db").db;
type Scope = Parameters<typeof hasPermission>[1];
function requirePermission(staff: StaffContext, permission: Scope) {
  if (
    staff.accountStatus !== "ACTIVE" ||
    !hasPermission(staff.roles, permission)
  )
    throw new GameChildError("FORBIDDEN");
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new GameChildError("INVALID_INPUT");
  return result.data;
}

const lifecycle = gameChildRevisionSchema.extend({
  action: z.enum([
    "approve",
    "publish",
    "hide",
    "archive",
    "restore",
    "delete",
  ]),
});
const edit = gameChildRevisionSchema.extend({ edits: gameChildInputSchema });
const pagination = z.strictObject({
  destination: gameChildReferenceSchema.shape.destination,
  page: z.int().min(1).max(1000).default(1),
  pageSize: z.int().min(1).max(100).default(30),
  includeDeleted: z.boolean().default(false),
});
type Child = NonNullable<Awaited<ReturnType<typeof readGameChild>>>;
function checkRevision(row: Child, revision: string) {
  if (row.updatedAt.toISOString() !== revision)
    throw new GameChildError("CONFLICT");
}

function currentInput(row: Child): GameChildInput {
  const core = {
    name: row.name,
    description: row.description,
    release: readCatalogueRelease(row.releaseDate, row.partialReleaseDate),
  };
  switch (row.destination) {
    case "GAME_VERSION":
      return {
        ...core,
        destination: row.destination,
        kind: row.kind,
        platforms: row.platforms.map(
          ({ platformId, releaseDate, partialReleaseDate, releaseStatus }) => ({
            platformId,
            release: readCatalogueRelease(releaseDate, partialReleaseDate),
            releaseStatus,
          }),
        ),
        requirements: row.requirements.map(
          ({
            platform,
            tier,
            os,
            cpu,
            gpu,
            ramMb,
            storageMb,
            directX,
            additionalNotes,
          }) => ({
            platform,
            tier,
            os,
            cpu,
            gpu,
            ramMb,
            storageMb,
            directX,
            additionalNotes,
          }),
        ),
      };
    case "GAME_EDITION":
      return {
        ...core,
        destination: row.destination,
        versionId: row.versionId,
        platformIds: row.platforms.map(({ platformId }) => platformId),
        expansionIds: row.expansions.map(
          ({ expansionTitleId }) => expansionTitleId,
        ),
        addOnIds: row.addOns.map(({ addOnId }) => addOnId),
      };
    case "GAME_ADD_ON":
      return { ...core, destination: row.destination, kind: row.kind };
  }
}

async function record(
  tx: Prisma.TransactionClient,
  staff: StaffContext,
  requestId: string,
  action: string,
  child: {
    id: string;
    destination: GameChildDestination;
    parentTitleId: string;
  },
  changes: NonNullable<Parameters<typeof appendAuditEvent>[1]["changes"]> = {},
) {
  await appendAuditEvent(tx, {
    actorId: staff.userId,
    actorRoles: [...staff.roles],
    requestId,
    action: `catalogue.game_child.${action}`,
    targetType: "gameChild",
    targetId: child.id,
    result: "SUCCESS",
    changes: {
      gameImport: {
        parentTitleId: child.parentTitleId,
        destination: child.destination,
        resultId: child.id,
      },
      ...changes,
    },
  });
}

export function createGameChildAdmin(db: Database) {
  return {
    async list(staff: StaffContext, parent: string, input: unknown) {
      requirePermission(staff, PERMISSION.CONTENT_READ);
      const parentTitleId = parse(canonicalIdSchema, parent);
      const { destination, page, pageSize, includeDeleted } = parse(
        pagination,
        input,
      );
      const where = {
        parentTitleId,
        ...(!includeDeleted && { deletedAt: null }),
      };
      const query = {
        where,
        skip: (page - 1) * pageSize,
        take: pageSize + 1,
        orderBy: [{ name: "asc" as const }, { id: "asc" as const }],
      };
      const rows =
        destination === "GAME_VERSION"
          ? await db.gameVersion.findMany(query)
          : destination === "GAME_EDITION"
            ? await db.gameEdition.findMany(query)
            : await db.gameAddOn.findMany(query);
      return {
        destination,
        page,
        pageSize,
        hasMore: rows.length > pageSize,
        items: rows.slice(0, pageSize),
      };
    },
    get(staff: StaffContext, parent: string, input: unknown) {
      requirePermission(staff, PERMISSION.CONTENT_READ);
      return readGameChild(
        db,
        parse(canonicalIdSchema, parent),
        parse(gameChildReferenceSchema, input),
      );
    },
    create(
      staff: StaffContext,
      parent: string,
      input: unknown,
      requestId: string,
    ) {
      requirePermission(staff, PERMISSION.CONTENT_CREATE);
      const parentTitleId = parse(canonicalIdSchema, parent);
      const edits = parse(gameChildInputSchema, input);
      return db.$transaction(async (tx) => {
        await lockGameParent(tx, parentTitleId);
        const child = await writeGameChild(tx, parentTitleId, edits);
        await record(tx, staff, requestId, "created", child);
        return readGameChild(tx, parentTitleId, child);
      });
    },
    edit(
      staff: StaffContext,
      parent: string,
      input: unknown,
      requestId: string,
    ) {
      requirePermission(staff, PERMISSION.CONTENT_UPDATE);
      const parentTitleId = parse(canonicalIdSchema, parent);
      const value = parse(edit, input);
      if (value.destination !== value.edits.destination)
        throw new GameChildError("INVALID_INPUT");
      return db.$transaction(async (tx) => {
        await lockGameParent(tx, parentTitleId);
        const row = await readGameChild(tx, parentTitleId, value);
        if (!row) throw new GameChildError("NOT_FOUND");
        checkRevision(row, value.revision);
        if (row.deletedAt || row.publicationStatus === "ARCHIVED")
          throw new GameChildError("INVALID_TRANSITION");
        const child = await writeGameChild(tx, parentTitleId, value.edits, row);
        await record(tx, staff, requestId, "edited", child);
        return readGameChild(tx, parentTitleId, child);
      });
    },
    transition(
      staff: StaffContext,
      parent: string,
      input: unknown,
      requestId: string,
    ) {
      const parentTitleId = parse(canonicalIdSchema, parent);
      const value = parse(lifecycle, input);
      const { action } = value;
      requirePermission(
        staff,
        action === "delete" || action === "restore" || action === "archive"
          ? PERMISSION.CONTENT_DELETE
          : PERMISSION.CONTENT_PUBLISH,
      );
      return db.$transaction(async (tx) => {
        if (action === "publish" || action === "approve")
          await lockGameParent(tx, parentTitleId, action === "publish");
        else
          await tx.$queryRaw`SELECT id FROM titles WHERE id = ${parentTitleId} FOR UPDATE`;
        const row = await readGameChild(tx, parentTitleId, value);
        if (!row) throw new GameChildError("NOT_FOUND");
        checkRevision(row, value.revision);
        const restored = action === "restore";
        const deleted = action === "delete";
        const valid =
          (!row.deletedAt || restored) &&
          ((restored &&
            (row.deletedAt ||
              ["ARCHIVED", "HIDDEN"].includes(row.publicationStatus))) ||
            deleted ||
            (action === "archive" && row.publicationStatus !== "ARCHIVED") ||
            (action === "hide" && row.publicationStatus === "PUBLISHED") ||
            (action === "approve" &&
              row.publicationStatus === "DRAFT" &&
              row.reviewStatus !== "APPROVED") ||
            (action === "publish" &&
              row.publicationStatus === "DRAFT" &&
              row.reviewStatus === "APPROVED"));
        if (!valid) throw new GameChildError("INVALID_TRANSITION");
        if (action === "publish" || action === "approve")
          await validateGameChild(
            tx,
            parentTitleId,
            currentInput(row),
            action === "publish",
          );
        const updatedAt = new Date(
          Math.max(Date.now(), row.updatedAt.getTime() + 1),
        );
        const publicationStatus =
          action === "publish"
            ? "PUBLISHED"
            : action === "hide"
              ? "HIDDEN"
              : action === "archive" || deleted
                ? "ARCHIVED"
                : restored
                  ? "DRAFT"
                  : row.publicationStatus;
        const reviewStatus =
          action === "approve" ? "APPROVED" : row.reviewStatus;
        const data = {
          publicationStatus,
          reviewStatus,
          updatedAt,
          deletedAt: deleted ? updatedAt : restored ? null : row.deletedAt,
        } as const;
        if (row.destination === "GAME_VERSION")
          await tx.gameVersion.update({ where: { id: row.id }, data });
        else if (row.destination === "GAME_EDITION")
          await tx.gameEdition.update({ where: { id: row.id }, data });
        else await tx.gameAddOn.update({ where: { id: row.id }, data });
        await record(tx, staff, requestId, action, row, {
          publicationStatus: {
            before: row.publicationStatus,
            after: publicationStatus,
          },
          reviewStatus: { before: row.reviewStatus, after: reviewStatus },
        });
        return readGameChild(tx, parentTitleId, row);
      });
    },
  };
}

export { GameChildError };
