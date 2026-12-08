import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { Prisma, StaffRole } from "@townhawll/db";
import { z } from "zod";
import { auditChangesSchema, redactAuditReason } from "./contracts.ts";

export const auditResults = ["SUCCESS", "FAILURE", "DENIED"] as const;
const auditFilters = z.object({
  q: z.string().trim().max(128).catch(""),
  targetType: z
    .string()
    .trim()
    .regex(/^[a-z][a-zA-Z0-9_.-]{1,99}$/)
    .optional()
    .catch(undefined),
  targetId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,128}$/)
    .optional()
    .catch(undefined),
  result: z.enum(auditResults).optional().catch(undefined),
  sort: z.enum(["newest", "oldest"]).catch("newest"),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});

const summarySelect = {
  id: true,
  action: true,
  actorId: true,
  actor: { select: { name: true } },
  targetType: true,
  targetId: true,
  result: true,
  createdAt: true,
} satisfies Prisma.AdminAuditEventSelect;

type AuditReader = { roles: readonly StaffRole[] };
const pageSize = 25;

export async function listActivity(
  staff: AuditReader,
  input: unknown,
  view: "page" | "recent" = "page",
) {
  requirePermission(staff.roles, PERMISSION.AUDIT_READ);
  const filters = auditFilters.parse(input);
  // PostgreSQL ILIKE treats these characters as wildcards unless escaped.
  const contains = {
    contains: filters.q.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive",
  } as const;
  const where: Prisma.AdminAuditEventWhereInput = {
    ...(filters.result && { result: filters.result }),
    ...(filters.targetType && { targetType: filters.targetType }),
    ...(filters.targetId && { targetId: filters.targetId }),
    ...(filters.q && {
      OR: [
        { action: contains },
        { actorId: contains },
        { actor: { name: contains } },
        { targetId: contains },
        { requestId: contains },
      ],
    }),
  };
  const { db } = await import("@townhawll/db");
  const direction = filters.sort === "oldest" ? "asc" : "desc";
  const query = {
    where,
    select: summarySelect,
    orderBy: [{ createdAt: direction }, { id: direction }],
  } satisfies Prisma.AdminAuditEventFindManyArgs;
  if (view === "recent") {
    const events = await db.adminAuditEvent.findMany({ ...query, take: 5 });
    return { events, filters, page: 1, pages: 1, total: events.length };
  }
  return db.$transaction(
    async (tx) => {
      const total = await tx.adminAuditEvent.count({ where });
      const pages = Math.min(10_000, Math.max(1, Math.ceil(total / pageSize)));
      const page = Math.min(filters.page, pages);
      const events = await tx.adminAuditEvent.findMany({
        ...query,
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { events, filters, page, pages, total };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function readActivity(staff: AuditReader, eventId: string) {
  requirePermission(staff.roles, PERMISSION.AUDIT_READ);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(eventId)) return null;
  const { db } = await import("@townhawll/db");
  const event = await db.adminAuditEvent.findUnique({
    where: { id: eventId },
    select: {
      ...summarySelect,
      actorRoles: true,
      reason: true,
      requestId: true,
      changes: true,
    },
  });
  if (!event) return null;
  const changes = auditChangesSchema.safeParse(event.changes);
  return {
    ...event,
    reason: redactAuditReason(event.reason),
    changes: changes.success ? changes.data : null,
  };
}
