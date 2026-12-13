import { createHash, randomUUID } from "node:crypto";
import type { AuditEventInput } from "@townhawll/audit";
import { appendAuditEvent } from "@townhawll/audit/server";
import { canManageStaff } from "@townhawll/auth/staff-management";
import {
  PERMISSION,
  requirePermission,
  type Permission,
} from "@townhawll/auth/permissions";
import { lockStaffRoles } from "@townhawll/auth/staff-administration";
import type { StaffContext } from "@townhawll/auth/staff-context";
import {
  accountStatusSelect,
  activeSanctions,
  effectiveAccountStatus,
} from "@townhawll/db/account-enforcement";
import {
  createNotification,
  type NotificationInput,
} from "@townhawll/db/notification-delivery";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";

import { canonicalIdSchema } from "./contracts.ts";
import { submitReportSchema } from "./report-contracts.ts";

type Tx = Prisma.TransactionClient;
type AuditSummary = NonNullable<
  NonNullable<AuditEventInput["changes"]>["moderation"]
>;
const MOD = PERMISSION.MODERATION_ACTION;
const reportStatus = z.enum(["PENDING", "IN_REVIEW", "RESOLVED", "DISMISSED"]);
const listInput = z
  .strictObject({
    page: z.number().int().min(1).max(100_000).default(1),
    pageSize: z.number().int().min(1).max(50).default(20),
    query: z.string().trim().max(150).optional(),
    sort: z.enum(["newest", "oldest"]).default("newest"),
    targetType: submitReportSchema.shape.targetType.optional(),
    reason: submitReportSchema.shape.reason.optional(),
    status: reportStatus.optional(),
    createdFrom: z.date().optional(),
    createdBefore: z.date().optional(),
  })
  .refine(
    ({ createdFrom, createdBefore }) =>
      !createdFrom || !createdBefore || createdFrom < createdBefore,
    {
      message: "The start date must precede the end date.",
    },
  );
const dateFields = {
  createdFrom: z.date().optional(),
  createdBefore: z.date().optional(),
};
const pageInput = z.strictObject({
  page: listInput.shape.page,
  pageSize: listInput.shape.pageSize,
});
const explanation = z.string().trim().min(1).max(1000);
const reason = z.string().trim().min(3).max(500);
const actionType = z.enum([
  "WARN",
  "RESTRICT",
  "BAN",
  "HIDE_REVIEW",
  "HIDE_COLLECTION",
]);
const actionInput = z
  .strictObject({
    type: actionType,
    targetId: canonicalIdSchema,
    reportId: canonicalIdSchema.optional(),
    reason,
    userFacingReason: reason.optional(),
    internalNote: explanation.optional(),
    expiresAt: z.date().optional(),
    resolveReport: z.boolean().optional(),
    operationId: z.uuid().optional(),
  })
  .refine(
    ({ type, expiresAt }) =>
      type === "RESTRICT" ? Boolean(expiresAt) : type === "BAN" || !expiresAt,
    {
      message:
        "Restrictions require an expiration. Only restrictions and bans can expire.",
      path: ["expiresAt"],
    },
  );
const updateReportInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("note"), text: explanation }),
  z.strictObject({
    action: z.literal("transition"),
    status: reportStatus.exclude(["PENDING"]),
    reason,
  }),
]);
type ActionType = z.infer<typeof actionType>;

const actionNotificationTypes = {
  WARN: "ACCOUNT_WARNING",
  RESTRICT: "ACCOUNT_RESTRICTED",
  BAN: "ACCOUNT_BANNED",
  HIDE_REVIEW: "CONTENT_HIDDEN",
  HIDE_COLLECTION: "CONTENT_HIDDEN",
} satisfies Record<ActionType, NotificationInput["type"]>;

export class ModerationOperationError extends Error {
  override name = "ModerationOperationError";
}

const identity = {
  id: true,
  profile: {
    select: { username: true, displayName: true, avatarUrl: true },
  },
} as const;
const reportContext = {
  reporter: { select: identity },
  targetUser: {
    select: {
      id: true,
      status: true,
      profile: {
        select: {
          username: true,
          displayName: true,
          avatarUrl: true,
          bio: true,
        },
      },
    },
  },
  review: {
    select: {
      id: true,
      text: true,
      spoiler: true,
      createdAt: true,
      titleId: true,
      userId: true,
      moderationHiddenAt: true,
      user: { select: identity },
      title: { select: { id: true, title: true, slug: true, type: true } },
    },
  },
  collection: {
    select: {
      id: true,
      name: true,
      description: true,
      slug: true,
      ownerId: true,
      visibility: true,
      deletedAt: true,
      moderationHiddenAt: true,
      owner: { select: identity },
      _count: { select: { items: true } },
    },
  },
  title: {
    select: {
      id: true,
      title: true,
      slug: true,
      type: true,
      publicationStatus: true,
      deletedAt: true,
    },
  },
} satisfies Prisma.ReportInclude;

const belongsToAccount = (userId: string): Prisma.ReportWhereInput => ({
  OR: [
    { targetType: "PROFILE", targetId: userId },
    { review: { userId } },
    { collection: { ownerId: userId } },
  ],
});
const contains = (value: string) =>
  ({
    contains: value.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive",
  }) as const;
function identityMatches(query: string): Prisma.UserWhereInput {
  const text = contains(query);
  return {
    OR: [
      { id: query },
      { email: text },
      { name: text },
      { profile: { OR: [{ username: text }, { displayName: text }] } },
    ],
  };
}
const recent = [{ createdAt: "desc" }, { id: "desc" }] as const;

async function currentStaff(
  db: Tx,
  staff: StaffContext,
  permission: Permission,
) {
  const actor = await db.user.findUnique({
    where: { id: staff.userId, emailVerified: { not: null } },
    select: {
      ...accountStatusSelect(),
      staffRoleAssignments: { select: { role: true } },
    },
  });
  if (!actor || effectiveAccountStatus(actor) !== "ACTIVE")
    throw new ModerationOperationError("This staff account is unavailable.");
  return requirePermission(
    actor.staffRoleAssignments.map(({ role }) => role),
    permission,
  ).roles;
}

async function withStaff<T>(
  db: PrismaClient,
  staff: StaffContext,
  permission: Permission,
  work: (
    tx: Tx,
    roles: StaffContext["roles"],
    audit: (
      action: string,
      targetType: string,
      id: string,
      reason: string,
      changes: AuditSummary,
    ) => Promise<unknown>,
  ) => Promise<T>,
) {
  requirePermission(staff.roles, permission);
  return db.$transaction(async (tx) => {
    // Share the staff-role mutation lock to keep permissions and privileged targets stable.
    await lockStaffRoles(tx);
    const roles = await currentStaff(tx, staff, permission);
    const requestId = randomUUID();
    return work(
      tx,
      roles,
      (action, targetType, targetId, auditReason, changes) =>
        appendAuditEvent(tx, {
          actorId: staff.userId,
          actorRoles: [...roles],
          action: `moderation.${action}`,
          targetType,
          targetId,
          reason: auditReason,
          requestId,
          result: "SUCCESS",
          changes: { moderation: changes },
        }),
    );
  });
}

async function listReportsWhere(
  db: PrismaClient,
  staff: StaffContext,
  where: Prisma.ReportWhereInput,
  { page, pageSize }: z.output<typeof pageInput>,
  sort: "newest" | "oldest" = "newest",
) {
  requirePermission(staff.roles, PERMISSION.MODERATION_READ);
  return db.$transaction(
    async (tx) => {
      await currentStaff(tx, staff, PERMISSION.MODERATION_READ);
      const total = await tx.report.count({ where });
      const items = await tx.report.findMany({
        where,
        orderBy:
          sort === "oldest"
            ? [{ createdAt: "asc" }, { id: "asc" }]
            : [...recent],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: reportContext,
      });
      const groups = items.length
        ? await tx.report.groupBy({
            by: ["targetType", "targetId"],
            where: {
              OR: items.map(({ targetType, targetId }) => ({
                targetType,
                targetId,
              })),
            },
            _count: { _all: true },
          })
        : [];
      const counts = new Map(
        groups.map(({ targetType, targetId, _count }) => [
          `${targetType}:${targetId}`,
          _count._all,
        ]),
      );
      return {
        items: items.map((item) => ({
          ...item,
          relatedCount:
            (counts.get(`${item.targetType}:${item.targetId}`) ?? 1) - 1,
        })),
        total,
        page,
        pageSize,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export function listModerationReports(
  db: PrismaClient,
  staff: StaffContext,
  input: z.input<typeof listInput> = {},
) {
  const {
    targetType,
    query,
    sort,
    reason,
    status,
    createdFrom,
    createdBefore,
    page,
    pageSize,
  } = listInput.parse(input);
  return listReportsWhere(
    db,
    staff,
    {
      ...(targetType && { targetType }),
      ...(query && {
        OR: [
          { id: query },
          { targetId: query },
          { explanation: contains(query) },
          { reporter: identityMatches(query) },
          { targetUser: identityMatches(query) },
          { review: { text: contains(query) } },
          { collection: { name: contains(query) } },
          { title: { title: contains(query) } },
        ],
      }),
      ...(reason && { reason }),
      ...(status && { status }),
      ...((createdFrom || createdBefore) && {
        createdAt: {
          ...(createdFrom && { gte: createdFrom }),
          ...(createdBefore && { lt: createdBefore }),
        },
      }),
    },
    { page, pageSize },
    sort,
  );
}

export async function getModerationReport(
  db: PrismaClient,
  staff: StaffContext,
  rawId: string,
) {
  requirePermission(staff.roles, PERMISSION.MODERATION_READ);
  const id = canonicalIdSchema.parse(rawId);
  await currentStaff(db, staff, PERMISSION.MODERATION_READ);
  return db.report.findUnique({
    where: { id },
    include: {
      ...reportContext,
      actions: { orderBy: [...recent], take: 20 },
      notes: {
        orderBy: [...recent],
        take: 20,
        include: { author: { select: identity } },
      },
    },
  });
}

export async function listRelatedModerationReports(
  db: PrismaClient,
  staff: StaffContext,
  rawId: string,
  input: z.input<typeof pageInput> = {},
) {
  requirePermission(staff.roles, PERMISSION.MODERATION_READ);
  await currentStaff(db, staff, PERMISSION.MODERATION_READ);
  const id = canonicalIdSchema.parse(rawId);
  const report = await db.report.findUnique({
    where: { id },
    select: { targetId: true, targetType: true },
  });
  if (!report) return null;
  return listReportsWhere(
    db,
    staff,
    { ...report, id: { not: id } },
    pageInput.parse(input),
  );
}

export function updateModerationReport(
  db: PrismaClient,
  staff: StaffContext,
  rawId: string,
  raw: z.input<typeof updateReportInput>,
) {
  const id = canonicalIdSchema.parse(rawId);
  const input = updateReportInput.parse(raw);
  return withStaff(db, staff, MOD, async (tx, _roles, audit) => {
    await tx.$queryRaw`SELECT id FROM reports WHERE id = ${id} FOR NO KEY UPDATE`;
    const report = await tx.report.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!report) throw new ModerationOperationError("Report unavailable.");
    if (input.action === "note") {
      await tx.reportNote.create({
        data: { reportId: id, authorId: staff.userId, text: input.text },
      });
      await audit(
        "report.noteAdded",
        "report",
        id,
        "Added an internal report note.",
        { reportId: id },
      );
      return;
    }
    await transitionReport(
      tx,
      staff.userId,
      id,
      report.status,
      input.status,
      input.reason,
      audit,
    );
  });
}

type ModerationAudit = Parameters<Parameters<typeof withStaff>[3]>[2];

async function transitionReport(
  tx: Tx,
  actorId: string,
  id: string,
  before: z.infer<typeof reportStatus>,
  after: Exclude<z.infer<typeof reportStatus>, "PENDING">,
  resolution: string,
  audit: ModerationAudit,
) {
  if (before === "RESOLVED" || before === "DISMISSED")
    throw new ModerationOperationError("This report is already closed.");
  if (before === after) return;
  const { reporterId } = await tx.report.update({
    where: { id },
    data: {
      status: after,
      ...(after !== "IN_REVIEW" && {
        resolvedAt: new Date(),
        resolvedById: actorId,
        resolutionNote: resolution,
      }),
    },
    select: { reporterId: true },
  });
  await audit("report.statusChanged", "report", id, resolution, {
    reportId: id,
    before,
    after,
  });
  if (after !== "IN_REVIEW" && reporterId)
    await createNotification(tx, {
      type: "REPORT_RESOLVED",
      recipientId: reporterId,
      reportId: id,
    });
}

export function actionPermission(type: ActionType) {
  if (type === "BAN") return PERMISSION.MODERATION_BAN_USER;
  if (type === "RESTRICT") return PERMISSION.MODERATION_RESTRICT_USER;
  return MOD;
}

export function contentType(type: ActionType) {
  if (type === "HIDE_REVIEW") return "review";
  if (type === "HIDE_COLLECTION") return "collection";
  return "user";
}

async function checkReportLink(
  tx: Tx,
  type: ActionType,
  targetId: string,
  reportId: string,
) {
  const report = await tx.report.findUnique({
    where: { id: reportId },
    select: {
      targetId: true,
      targetType: true,
      review: { select: { userId: true } },
      collection: { select: { ownerId: true } },
    },
  });
  const scope = contentType(type);
  const matches =
    report &&
    (scope === "user"
      ? (report.targetType === "PROFILE" && report.targetId === targetId) ||
        report.review?.userId === targetId ||
        report.collection?.ownerId === targetId
      : report.targetType === (scope === "review" ? "REVIEW" : "COLLECTION") &&
        report.targetId === targetId);
  if (!matches)
    throw new ModerationOperationError(
      "The report does not apply to this target.",
    );
}

async function lockModerationUser(
  tx: Tx,
  staff: StaffContext,
  targetId: string,
) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${targetId} FOR NO KEY UPDATE`;
  const target = await tx.user.findUnique({
    where: { id: targetId },
    select: {
      ...accountStatusSelect(),
      staffRoleAssignments: { select: { role: true } },
    },
  });
  if (!target || target.status === "DELETED")
    throw new ModerationOperationError("User unavailable.");
  const roles = target.staffRoleAssignments.map(({ role }) => role);
  if (
    targetId === staff.userId ||
    roles.includes("OWNER") ||
    (roles.length && !canManageStaff(staff.roles, roles))
  )
    throw new ModerationOperationError(
      "This staff member cannot moderate that account.",
    );
  return effectiveAccountStatus(target);
}

async function setContentHidden(
  tx: Tx,
  scope: "review" | "collection",
  targetId: string,
  hiddenAt: Date | null,
  actorId: string,
) {
  const hidden = hiddenAt !== null;
  // Moderation changes visibility without making a review look edited.
  const count =
    scope === "review"
      ? await tx.$executeRaw`
        UPDATE reviews SET moderation_hidden_at = ${hiddenAt}
        WHERE id = ${targetId} AND (moderation_hidden_at IS NULL) = ${hidden}
          AND (NOT ${hidden} OR user_id <> ${actorId})
      `
      : await tx.$executeRaw`
        UPDATE collections SET moderation_hidden_at = ${hiddenAt}
        WHERE id = ${targetId} AND source = 'COMMUNITY'
          AND (moderation_hidden_at IS NULL) = ${hidden}
          AND (NOT ${hidden} OR (deleted_at IS NULL AND owner_id <> ${actorId}))
      `;
  if (!count)
    throw new ModerationOperationError(
      hidden ? "Content cannot be hidden." : "Content cannot be restored.",
    );
}

export function applyModerationAction(
  db: PrismaClient,
  staff: StaffContext,
  raw: z.input<typeof actionInput>,
) {
  const input = actionInput.parse(raw);
  const { type, targetId, reportId } = input;
  const operationActionId = input.operationId
    ? createHash("sha256")
        .update(JSON.stringify(["moderation", staff.userId, input]))
        .digest("hex")
    : null;
  return withStaff(
    db,
    staff,
    actionPermission(type),
    async (tx, roles, audit) => {
      if (input.resolveReport) requirePermission(roles, MOD);
      if (operationActionId) {
        // withStaff already serializes moderation writes under the staff-role lock.
        const existing = await tx.moderationAction.findUnique({
          where: { id: operationActionId },
          select: { id: true },
        });
        if (existing) return existing;
      }
      if (reportId) await checkReportLink(tx, type, targetId, reportId);
      if (input.resolveReport) {
        if (!reportId)
          throw new ModerationOperationError("Select a report to resolve.");
        await tx.$queryRaw`SELECT id FROM reports WHERE id = ${reportId} FOR NO KEY UPDATE`;
        const report = await tx.report.findUnique({
          where: { id: reportId },
          select: { status: true },
        });
        if (!report) throw new ModerationOperationError("Report unavailable.");
        await transitionReport(
          tx,
          staff.userId,
          reportId,
          report.status,
          "RESOLVED",
          input.reason,
          audit,
        );
      }
      const now = new Date();
      if (input.expiresAt && input.expiresAt <= now)
        throw new ModerationOperationError(
          "The expiration must be in the future.",
        );
      const scope = contentType(type);
      const before =
        scope === "user"
          ? await lockModerationUser(tx, { ...staff, roles }, targetId)
          : "AVAILABLE";
      if (scope !== "user")
        await setContentHidden(tx, scope, targetId, now, staff.userId);
      const affectedUserId =
        scope === "review"
          ? (
              await tx.review.findUniqueOrThrow({
                where: { id: targetId },
                select: { userId: true },
              })
            ).userId
          : scope === "collection"
            ? (
                await tx.collection.findUniqueOrThrow({
                  where: { id: targetId },
                  select: { ownerId: true },
                })
              ).ownerId
            : null;
      const record = await tx.moderationAction.create({
        data: {
          ...(operationActionId && { id: operationActionId }),
          type,
          targetId,
          actorId: staff.userId,
          reason: input.reason,
          userFacingReason: input.userFacingReason ?? null,
          affectedUserId,
          internalNote: input.internalNote ?? null,
          expiresAt: input.expiresAt ?? null,
          reportId: reportId ?? null,
          ...(scope === "user"
            ? { targetUserId: targetId }
            : scope === "review"
              ? { reviewId: targetId }
              : { collectionId: targetId }),
        },
        select: { id: true },
      });
      const after =
        scope === "user"
          ? effectiveAccountStatus(
              await tx.user.findUniqueOrThrow({
                where: { id: targetId },
                select: accountStatusSelect(),
              }),
            )
          : "HIDDEN";
      await audit(
        `action.${type.toLowerCase()}`,
        scope,
        targetId,
        input.reason,
        {
          actionId: record.id,
          ...(reportId && { reportId }),
          before,
          after,
          ...(input.expiresAt && { expiresAt: input.expiresAt.toISOString() }),
        },
      );
      const recipientId = scope === "user" ? targetId : affectedUserId;
      if (recipientId)
        await createNotification(tx, {
          type: actionNotificationTypes[type],
          recipientId,
          moderationActionId: record.id,
        });
      return record;
    },
  );
}

export async function revokeModerationAction(
  db: PrismaClient,
  staff: StaffContext,
  rawId: string,
  rawReason: string,
) {
  const id = canonicalIdSchema.parse(rawId);
  const revokeReason = reason.parse(rawReason);
  // Read requires permission before looking up the kind used for the write permission.
  requirePermission(staff.roles, PERMISSION.MODERATION_READ);
  await currentStaff(db, staff, PERMISSION.MODERATION_READ);
  const stored = await db.moderationAction.findUnique({
    where: { id },
    select: { type: true },
  });
  if (!stored || stored.type === "WARN")
    throw new ModerationOperationError("This action cannot be revoked.");
  return withStaff(
    db,
    staff,
    actionPermission(stored.type),
    async (tx, roles, audit) => {
      const action = await tx.moderationAction.findUniqueOrThrow({
        where: { id },
      });
      const now = new Date();
      if (action.revokedAt || (action.expiresAt && action.expiresAt <= now))
        throw new ModerationOperationError("This action is no longer active.");
      const scope = contentType(action.type);
      const targetId = action.targetId;
      const before =
        scope === "user"
          ? await lockModerationUser(tx, { ...staff, roles }, targetId)
          : "HIDDEN";
      if (scope !== "user")
        await setContentHidden(tx, scope, targetId, null, staff.userId);
      await tx.moderationAction.update({
        where: { id },
        data: { revokedAt: now, revokedById: staff.userId, revokeReason },
      });
      const after =
        scope === "user"
          ? effectiveAccountStatus(
              await tx.user.findUniqueOrThrow({
                where: { id: targetId },
                select: accountStatusSelect(),
              }),
            )
          : "RESTORED";
      await audit(
        scope === "user" ? "action.revoked" : "content.restored",
        scope,
        targetId,
        revokeReason,
        {
          actionId: id,
          before,
          after,
          ...(action.reportId && { reportId: action.reportId }),
        },
      );
      const recipientId =
        scope === "user" ? action.targetUserId : action.affectedUserId;
      if (recipientId)
        await createNotification(tx, {
          type: scope === "user" ? "ENFORCEMENT_REVOKED" : "CONTENT_RESTORED",
          recipientId,
          moderationActionId: id,
        });
    },
  );
}

export async function listModerationActions(
  db: PrismaClient,
  staff: StaffContext,
  raw: z.input<typeof pageInput> & { targetId: string; type?: ActionType },
) {
  requirePermission(staff.roles, PERMISSION.MODERATION_READ);
  const { targetId: rawId, type: rawType, ...paging } = raw;
  const targetId = canonicalIdSchema.parse(rawId);
  const type = actionType.optional().parse(rawType);
  const { page, pageSize } = pageInput.parse(paging);
  await currentStaff(db, staff, PERMISSION.MODERATION_READ);
  return db.moderationAction.findMany({
    where: { targetId, ...(type && { type }) },
    orderBy: [...recent],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
}

const enforcementStates = ["ACTIVE", "EXPIRED", "REVOKED", "RECORDED"] as const;
const historyInput = pageInput.extend({
  ...dateFields,
  query: z.string().trim().max(150).optional(),
  type: actionType.optional(),
  target: z.enum(["user", "review", "collection"]).optional(),
  targetId: canonicalIdSchema.optional(),
  state: z.enum(enforcementStates).optional(),
  actor: z.string().trim().max(150).optional(),
});
const actionContext = {
  actor: { select: identity },
  revokedBy: { select: identity },
  targetUser: { select: identity },
  review: { select: { id: true, title: { select: { title: true } } } },
  collection: { select: { id: true, name: true, deletedAt: true } },
  report: { select: { id: true, targetType: true, status: true } },
} satisfies Prisma.ModerationActionInclude;

export { enforcementState } from "@townhawll/db/account-enforcement";

export async function listEnforcementHistory(
  db: PrismaClient,
  staff: StaffContext,
  raw: z.input<typeof historyInput> = {},
) {
  requirePermission(staff.roles, PERMISSION.MODERATION_READ);
  const {
    page,
    pageSize,
    query,
    type,
    target,
    targetId,
    state,
    actor,
    createdFrom,
    createdBefore,
  } = historyInput.parse(raw);
  const now = new Date();
  const states = {
    ACTIVE: {
      revokedAt: null,
      type: { not: "WARN" },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    EXPIRED: { revokedAt: null, expiresAt: { lte: now } },
    REVOKED: { revokedAt: { not: null } },
    RECORDED: { type: "WARN" },
  } satisfies Record<
    (typeof enforcementStates)[number],
    Prisma.ModerationActionWhereInput
  >;
  const types = {
    user: ["WARN", "RESTRICT", "BAN"],
    review: ["HIDE_REVIEW"],
    collection: ["HIDE_COLLECTION"],
  } satisfies Record<
    NonNullable<z.output<typeof historyInput>["target"]>,
    ActionType[]
  >;
  const where: Prisma.ModerationActionWhereInput = {
    ...(type && { type }),
    ...(targetId && { targetId }),
    ...(actor && { actor: identityMatches(actor) }),
    ...((createdFrom || createdBefore) && {
      createdAt: {
        ...(createdFrom && { gte: createdFrom }),
        ...(createdBefore && { lt: createdBefore }),
      },
    }),
    AND: [
      ...(target ? [{ type: { in: types[target] } }] : []),
      ...(state ? [states[state]] : []),
      ...(query
        ? [
            {
              OR: [
                { id: query },
                { targetId: query },
                { reason: contains(query) },
                { targetUser: identityMatches(query) },
                { review: { title: { title: contains(query) } } },
                { collection: { name: contains(query) } },
              ],
            },
          ]
        : []),
    ],
  };
  return db.$transaction(
    async (tx) => {
      await currentStaff(tx, staff, PERMISSION.MODERATION_READ);
      const total = await tx.moderationAction.count({ where });
      const items = await tx.moderationAction.findMany({
        where,
        include: actionContext,
        orderBy: [...recent],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { items, total, page, pageSize };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function getEnforcementAction(
  db: PrismaClient,
  staff: StaffContext,
  rawId: string,
) {
  requirePermission(staff.roles, PERMISSION.MODERATION_READ);
  const id = canonicalIdSchema.parse(rawId);
  await currentStaff(db, staff, PERMISSION.MODERATION_READ);
  return db.moderationAction.findUnique({
    where: { id },
    include: actionContext,
  });
}

export async function readModerationAccount(
  db: PrismaClient,
  staff: StaffContext,
  rawId: string,
) {
  requirePermission(staff.roles, PERMISSION.MODERATION_READ);
  const id = canonicalIdSchema.parse(rawId);
  return db.$transaction(
    async (tx) => {
      const actorRoles = await currentStaff(
        tx,
        staff,
        PERMISSION.MODERATION_READ,
      );
      const now = new Date();
      const account = await tx.user.findUnique({
        where: { id },
        select: {
          ...identity,
          ...accountStatusSelect(now),
          staffRoleAssignments: { select: { role: true } },
        },
      });
      if (!account) return null;
      const roles = account.staffRoleAssignments.map(({ role }) => role);
      const actions = await tx.moderationAction.findMany({
        where: { targetUserId: id, type: { in: ["WARN", "BAN", "RESTRICT"] } },
        include: actionContext,
        orderBy: [...recent],
        take: 20,
      });
      const active = await tx.moderationAction.findMany({
        where: { targetUserId: id, ...activeSanctions(now) },
        include: actionContext,
        orderBy: [...recent],
        take: 20,
      });
      const reports = await tx.report.findMany({
        where: belongsToAccount(id),
        orderBy: [...recent],
        take: 10,
      });
      const reportsCount = await tx.report.count({
        where: belongsToAccount(id),
      });
      return {
        id,
        profile: account.profile,
        status: effectiveAccountStatus(account),
        actions,
        active,
        reports,
        reportsCount,
        canEnforce:
          account.status !== "DELETED" &&
          staff.userId !== id &&
          !roles.includes("OWNER") &&
          (!roles.length || canManageStaff(actorRoles, roles)),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function listReportTransitions(
  db: PrismaClient,
  staff: StaffContext,
  rawId: string,
) {
  requirePermission(staff.roles, PERMISSION.MODERATION_READ);
  const id = canonicalIdSchema.parse(rawId);
  await currentStaff(db, staff, PERMISSION.MODERATION_READ);
  return db.adminAuditEvent.findMany({
    where: {
      targetType: "report",
      targetId: id,
      action: "moderation.report.statusChanged",
      result: "SUCCESS",
    },
    select: {
      id: true,
      actorId: true,
      actor: { select: identity },
      reason: true,
      changes: true,
      createdAt: true,
    },
    orderBy: [...recent],
    take: 25,
  });
}
