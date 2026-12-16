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
  availableGameContent,
  expansionMembership,
  GameChildError,
  lockGameParent,
  readGameChild,
  validateGameChild,
  writeGameChild,
} from "./game-child-persistence.ts";
import type { Prisma } from "@townhawll/db/runtime-client";
import { createRelatedGameDiscovery } from "./editorial/related-game-discovery.ts";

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

export type UnifiedPublishGameChild = {
  id: string;
  destination: GameChildDestination;
  name: string;
};

const INDEPENDENT_CHILD_LIFECYCLE_ACTIONS = new Set([
  "catalogue.game_child.hidden",
  "catalogue.game_child.archived",
  "catalogue.game_child.deleted",
  "catalogue.game_child.restored",
  "catalogue.game_child.published",
]);

function isGameChildDestination(value: unknown): value is GameChildDestination {
  return (
    value === "GAME_VERSION" ||
    value === "GAME_EDITION" ||
    value === "GAME_ADD_ON"
  );
}

export async function findUnifiedPublishGameChildren(
  tx: Prisma.TransactionClient,
  parentTitleId: string,
  parentReviewStatus: string,
  parentPublicationStatus: string,
): Promise<UnifiedPublishGameChild[]> {
  if (parentPublicationStatus !== "DRAFT") return [];
  const priorPublish = await tx.adminAuditEvent.findFirst({
    where: {
      targetType: "title",
      targetId: parentTitleId,
      action: "catalogue.title.published",
      result: "SUCCESS",
    },
    select: { id: true },
  });
  if (priorPublish) return [];
  const draft = await tx.editorialImportDraft.findUnique({
    where: { importedTitleId: parentTitleId },
    select: { id: true, status: true },
  });
  if (!draft || draft.status === "DISCARDED") return [];
  const importEvents = await tx.adminAuditEvent.findMany({
    where: {
      action: "catalogue.game_child.imported",
      targetType: "gameChild",
      result: "SUCCESS",
      changes: { path: ["gameImport", "parentTitleId"], equals: parentTitleId },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { targetId: true, createdAt: true, changes: true },
  });
  const imported: {
    id: string;
    destination: GameChildDestination;
    importedAt: Date;
  }[] = [];
  const seen = new Set<string>();
  for (const event of importEvents) {
    if (!event.targetId || seen.has(event.targetId)) continue;
    const gameImport =
      typeof event.changes === "object" &&
      event.changes !== null &&
      "gameImport" in event.changes
        ? (event.changes as { gameImport?: Record<string, unknown> }).gameImport
        : undefined;
    if (
      !gameImport ||
      gameImport.draftId !== draft.id ||
      gameImport.parentTitleId !== parentTitleId ||
      !isGameChildDestination(gameImport.destination)
    )
      continue;
    seen.add(event.targetId);
    imported.push({
      id: event.targetId,
      destination: gameImport.destination,
      importedAt: event.createdAt,
    });
  }
  if (!imported.length) return [];
  const [latestApproval, childEvents] = await Promise.all([
    tx.adminAuditEvent.findFirst({
      where: {
        targetType: "title",
        targetId: parentTitleId,
        action: "catalogue.title.approved",
        result: "SUCCESS",
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { createdAt: true },
    }),
    tx.adminAuditEvent.findMany({
      where: {
        targetType: "gameChild",
        targetId: { in: imported.map(({ id }) => id) },
        result: "SUCCESS",
        action: {
          in: [
            "catalogue.game_child.edited",
            ...INDEPENDENT_CHILD_LIFECYCLE_ACTIONS,
          ],
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { targetId: true, action: true, createdAt: true },
    }),
  ]);
  const excludedIds = new Set<string>();
  const latestUpdateByChild = new Map<string, Date>();
  for (const event of childEvents) {
    if (!event.targetId) continue;
    if (INDEPENDENT_CHILD_LIFECYCLE_ACTIONS.has(event.action))
      excludedIds.add(event.targetId);
    else if (
      event.action === "catalogue.game_child.edited" &&
      !latestUpdateByChild.has(event.targetId)
    )
      latestUpdateByChild.set(event.targetId, event.createdAt);
  }
  const eligible: UnifiedPublishGameChild[] = [];
  for (const item of imported) {
    if (excludedIds.has(item.id)) continue;
    const row = await readGameChild(tx, parentTitleId, {
      destination: item.destination,
      id: item.id,
    });
    if (!row || row.deletedAt !== null || row.publicationStatus !== "DRAFT")
      continue;
    if (row.reviewStatus !== "APPROVED") {
      if (parentReviewStatus !== "APPROVED") continue;
      const latestUpdate = latestUpdateByChild.get(item.id);
      if (
        latestUpdate &&
        latestUpdate > (latestApproval?.createdAt ?? item.importedAt)
      )
        continue;
    }
    eligible.push({
      id: row.id,
      destination: row.destination,
      name: row.name,
    });
  }
  const order: Record<GameChildDestination, number> = {
    GAME_VERSION: 0,
    GAME_EDITION: 1,
    GAME_ADD_ON: 2,
  };
  return eligible.sort((a, b) => order[a.destination] - order[b.destination]);
}

export async function publishUnifiedGameChildren(
  tx: Prisma.TransactionClient,
  staff: StaffContext,
  requestId: string,
  parentTitleId: string,
  candidates: readonly UnifiedPublishGameChild[],
) {
  if (!candidates.length) return;
  const ordered = [
    ...candidates.filter((item) => item.destination !== "GAME_EDITION"),
    ...candidates.filter((item) => item.destination === "GAME_EDITION"),
  ];
  for (const item of ordered) {
    const row = await readGameChild(tx, parentTitleId, item);
    if (!row || row.deletedAt !== null || row.publicationStatus !== "DRAFT")
      throw new GameChildError("CONFLICT");
    await validateGameChild(tx, parentTitleId, currentInput(row), true);
    const updatedAt = new Date(
      Math.max(Date.now(), row.updatedAt.getTime() + 1),
    );
    const data = {
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
      updatedAt,
    } as const;
    if (row.destination === "GAME_VERSION")
      await tx.gameVersion.update({ where: { id: row.id }, data });
    else if (row.destination === "GAME_EDITION")
      await tx.gameEdition.update({ where: { id: row.id }, data });
    else await tx.gameAddOn.update({ where: { id: row.id }, data });
    if (row.reviewStatus !== "APPROVED") {
      await record(tx, staff, requestId, "approve", row, {
        reviewStatus: { before: row.reviewStatus, after: "APPROVED" },
      });
    }
    await record(tx, staff, requestId, "publish", row, {
      publicationStatus: { before: row.publicationStatus, after: "PUBLISHED" },
      reviewStatus: { before: "APPROVED", after: "APPROVED" },
    });
  }
}

export function createGameChildAdmin(db: Database) {
  return {
    async lookup(staff: StaffContext, raw: unknown) {
      requirePermission(staff, PERMISSION.CONTENT_READ);
      const { kind, parentTitleId, query, ids } = parse(
        z.strictObject({
          kind: z.enum(["parent", "version", "expansion", "addOn", "platform"]),
          parentTitleId: canonicalIdSchema.optional(),
          query: z.string().trim().max(120).default(""),
          ids: z.array(canonicalIdSchema).max(100).optional(),
        }),
        raw,
      );
      const resolved = ids !== undefined;
      const base = {
        ...(resolved && { id: { in: ids } }),
      };
      const name = { contains: query, mode: "insensitive" as const };
      const take = resolved ? 100 : 20;
      if (kind === "parent" || kind === "expansion") {
        if (kind === "expansion" && !parentTitleId)
          throw new GameChildError("INVALID_INPUT");
        const rows = await db.title.findMany({
          where: {
            ...base,
            title: name,
            ...(!resolved && availableGameContent),
            ...(kind === "parent"
              ? { type: "GAME", game: { isNot: null } }
              : expansionMembership(parentTitleId!)),
          },
          select: { id: true, title: true },
          orderBy: [{ title: "asc" }, { id: "asc" }],
          take,
        });
        return rows.map(({ id, title }) => ({ id, name: title }));
      }
      const orderBy = [{ name: "asc" as const }, { id: "asc" as const }];
      const select = { id: true, name: true };
      if (kind === "platform")
        return db.platform.findMany({
          where: { ...base, name },
          select,
          orderBy,
          take,
        });
      if (!parentTitleId) throw new GameChildError("INVALID_INPUT");
      const args = {
        where: {
          ...base,
          parentTitleId,
          name,
          ...(!resolved && availableGameContent),
        },
        select,
        orderBy,
        take,
      };
      return kind === "version"
        ? db.gameVersion.findMany(args)
        : db.gameAddOn.findMany(args);
    },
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

export function gameChildView(row: Child | null) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    destination: row.destination,
    revision: row.updatedAt.toISOString(),
    publicationStatus: row.publicationStatus,
    reviewStatus: row.reviewStatus,
    deleted: row.deletedAt !== null,
    edits: currentInput(row),
    mappings: row.providerMappings.map(({ provider, providerId }) => ({
      provider,
      providerId,
    })),
  };
}

const adminCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("lookup"), input: z.unknown() }),
  z.strictObject({
    action: z.literal("discoverRelated"),
    parentTitleId: canonicalIdSchema,
  }),
  z.strictObject({
    action: z.enum(["list", "get", "create", "edit", "transition"]),
    parentTitleId: canonicalIdSchema,
    input: z.unknown(),
  }),
]);

export async function runGameChildAdminCommand(
  staff: StaffContext,
  raw: unknown,
  requestId: string,
) {
  const value = parse(adminCommand, raw);
  const { db } = await import("@townhawll/db");
  if (value.action === "discoverRelated")
    return createRelatedGameDiscovery(db).forCatalogue(
      staff,
      value.parentTitleId,
    );
  const admin = createGameChildAdmin(db);
  if (value.action === "lookup") return admin.lookup(staff, value.input);
  if (value.action === "list")
    return admin.list(staff, value.parentTitleId, value.input);
  const { parentTitleId, input, action } = value;
  const row =
    action === "get"
      ? await admin.get(staff, parentTitleId, input)
      : await admin[action](staff, parentTitleId, input, requestId);
  if (!row) throw new GameChildError("NOT_FOUND");
  return gameChildView(row);
}

export { GameChildError };
export type { RelatedGameDiscoveryResult } from "./editorial/related-game-discovery.ts";
