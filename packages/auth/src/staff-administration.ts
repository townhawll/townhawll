import { readEffectiveAccountStatus } from "./account-enforcement.ts";
import type { Prisma, StaffRole } from "@townhawll/db";
import { z } from "zod";
import {
  hasPermission,
  PERMISSION,
  requirePermission,
  staffRoleSchema,
} from "./permissions.ts";
import {
  canAssignRole,
  canManageStaff,
  canRemoveRole,
} from "./staff-management.ts";
import type { StaffContext } from "./staff-context.ts";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const roles = z
  .array(staffRoleSchema)
  .max(5)
  .refine((value) => new Set(value).size === value.length);
const roleChange = z.strictObject({
  userId: id,
  expectedRoles: roles,
  roles,
  confirmed: z.literal(true),
});
const filters = z.object({
  q: z.string().trim().max(100).catch(""),
  role: staffRoleSchema.optional().catch(undefined),
  view: z.enum(["staff", "users"]).catch("staff"),
  page: z.coerce.number().int().min(1).max(10000).catch(1),
});
const userSelect = {
  id: true,
  email: true,
  name: true,
  emailVerified: true,
  status: true,
  profile: { select: { username: true } },
  staffRoleAssignments: { select: { role: true }, orderBy: { role: "asc" } },
} satisfies Prisma.UserSelect;
type StaffReader = Pick<StaffContext, "userId" | "roles">;
type StaffAudit = (
  tx: Prisma.TransactionClient,
  input: {
    actorId: string;
    actorRoles: StaffRole[];
    action:
      "staff.access.granted" | "staff.roles.updated" | "staff.access.revoked";
    targetType: "staffUser";
    targetId: string;
    result: "SUCCESS" | "DENIED";
    reason: string;
    changes: { roles?: { before: StaffRole[]; after: StaffRole[] } };
    requestId: string;
  },
) => Promise<unknown>;

export async function lockStaffRoles(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('townhawll:staff-role-mutation',0))::text`;
}

export async function createStaffAdministration(audit: StaffAudit) {
  const { db } = await import("@townhawll/db");
  return {
    async list(actor: StaffReader, input: unknown) {
      requirePermission(actor.roles, PERMISSION.STAFF_READ);
      const query = filters.parse(input);
      const findingUsers = query.view === "users";
      if (findingUsers) requirePermission(actor.roles, PERMISSION.STAFF_INVITE);
      if (findingUsers && query.q.length < 2)
        return { users: [], query, total: 0, page: 1, pages: 1 };
      const match = {
        contains: query.q.replace(/[\\%_]/g, "\\$&"),
        mode: "insensitive",
      } as const;
      const where: Prisma.UserWhereInput = {
        ...(findingUsers
          ? {
              status: "ACTIVE",
              emailVerified: { not: null },
              staffRoleAssignments: { none: {} },
            }
          : {
              staffRoleAssignments: {
                some: query.role ? { role: query.role } : {},
              },
            }),
        ...(query.q && {
          OR: [
            { name: match },
            { email: match },
            { profile: { username: match } },
          ],
        }),
      };
      return db.$transaction(
        async (tx) => {
          const total = await tx.user.count({ where });
          const pages = Math.min(10000, Math.max(1, Math.ceil(total / 20)));
          const page = Math.min(query.page, pages);
          const users = await tx.user.findMany({
            where,
            select: userSelect,
            orderBy: [{ name: { sort: "asc", nulls: "last" } }, { id: "asc" }],
            skip: (page - 1) * 20,
            take: 20,
          });
          return { users, query, total, page, pages };
        },
        { isolationLevel: "RepeatableRead" },
      );
    },

    async read(actor: StaffReader, userId: string) {
      requirePermission(actor.roles, PERMISSION.STAFF_READ);
      if (!id.safeParse(userId).success) return null;
      return db.user.findFirst({
        where: {
          id: userId,
          OR: [
            { staffRoleAssignments: { some: {} } },
            ...(hasPermission(actor.roles, PERMISSION.STAFF_INVITE)
              ? [{ status: "ACTIVE" as const, emailVerified: { not: null } }]
              : []),
          ],
        },
        select: userSelect,
      });
    },

    async change(actorId: string, input: unknown, requestId: string) {
      const parsed = roleChange.safeParse(input);
      if (!parsed.success) return "invalid";
      const { userId, expectedRoles, roles: after } = parsed.data;
      return db.$transaction(
        async (tx) => {
          await lockStaffRoles(tx);
          await tx.$queryRaw`SELECT id FROM users WHERE id IN (${actorId}, ${userId}) ORDER BY id FOR UPDATE`;
          const [actor, target] = await Promise.all([
            tx.user.findUnique({ where: { id: actorId }, select: userSelect }),
            tx.user.findUnique({ where: { id: userId }, select: userSelect }),
          ]);
          const actorRoles =
            actor?.staffRoleAssignments.map(({ role }) => role) ?? [];
          if (
            !actor ||
            (await readEffectiveAccountStatus(tx, actorId)) !== "ACTIVE" ||
            !actor.emailVerified ||
            !hasPermission(actorRoles, PERMISSION.STAFF_READ)
          )
            return "forbidden";
          if (!target) return "missing";
          const before = target.staffRoleAssignments.map(({ role }) => role);
          if (
            expectedRoles.length !== before.length ||
            before.some((role) => !expectedRoles.includes(role))
          )
            return "conflict";
          const added = after.filter((role) => !before.includes(role));
          const removed = before.filter((role) => !after.includes(role));
          const action = !before.length
            ? "staff.access.granted"
            : !after.length
              ? "staff.access.revoked"
              : "staff.roles.updated";
          const event = {
            actorId,
            actorRoles,
            action,
            targetType: "staffUser" as const,
            targetId: userId,
            reason: "Staff role management.",
            requestId,
          } as const;
          const deny = async (result: "forbidden" | "last-owner") => {
            await audit(tx, { ...event, result: "DENIED", changes: {} });
            return result;
          };
          const permission = !before.length
            ? PERMISSION.STAFF_INVITE
            : !after.length
              ? PERMISSION.STAFF_DISABLE
              : PERMISSION.STAFF_UPDATE;
          if (
            !hasPermission(actorRoles, permission) ||
            !canManageStaff(actorRoles, before)
          )
            return deny("forbidden");
          const currentOwnerCount = removed.includes("OWNER")
            ? await tx.staffRoleAssignment.count({
                where: {
                  role: "OWNER",
                  ...(target.status === "ACTIVE" && target.emailVerified
                    ? {
                        user: {
                          status: "ACTIVE",
                          emailVerified: { not: null },
                        },
                      }
                    : {}),
                },
              })
            : 0;
          if (removed.includes("OWNER") && currentOwnerCount < 2)
            return deny("last-owner");
          if (
            added.some((role) => !canAssignRole(actorRoles, before, role)) ||
            removed.some(
              (role) =>
                !canRemoveRole(actorRoles, before, role, { currentOwnerCount }),
            )
          )
            return deny("forbidden");
          if (
            added.length &&
            ((await readEffectiveAccountStatus(tx, userId)) !== "ACTIVE" ||
              !target.emailVerified)
          )
            return "ineligible";
          if (!added.length && !removed.length) return "unchanged";

          if (removed.length)
            await tx.staffRoleAssignment.deleteMany({
              where: { userId, role: { in: removed } },
            });
          if (added.length)
            await tx.staffRoleAssignment.createMany({
              data: added.map((role) => ({ userId, role })),
            });
          await audit(tx, {
            ...event,
            result: "SUCCESS",
            changes: { roles: { before, after } },
          });
          return !after.length ? "revoked" : "updated";
        },
        { isolationLevel: "ReadCommitted" },
      );
    },
  };
}
