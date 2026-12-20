import {
  scheduleMediaDispatch,
  type MediaDispatchScheduler,
} from "./media-dispatch.ts";
import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import {
  mediaProcessorWorkerSchema,
  mediaSwitchEnabled,
} from "@townhawll/config/queue-env";
import type { Prisma } from "@townhawll/db";
import { catalogueMediaSwitches } from "@townhawll/db/media-controls";
import { z } from "zod";
import {
  catalogueArtworkRetryWhere,
  retryCatalogueArtwork,
} from "./catalogue-media.ts";

const artworkScope = {
  visibility: "PUBLIC",
  OR: [
    { title: { deletedAt: null }, purpose: { in: ["POSTER", "HERO_ART"] } },
    { season: { series: { deletedAt: null } }, purpose: "POSTER" },
    {
      person: { credits: { some: { title: { deletedAt: null } } } },
      purpose: "PERSON_IMAGE",
    },
  ],
} satisfies Prisma.MediaAssetWhereInput;
const mediaScope = {
  asset: artworkScope,
  OR: [
    { selectionRevision: { not: null } },
    { activatedAt: { not: null } },
    { status: "DELETING" },
  ],
} satisfies Prisma.MediaAssetVersionWhereInput;
const mediaFailures = {
  dispatchAfter: null,
  OR: [{ status: "FAILED" }, { failureStage: { not: null }, deletedAt: null }],
} satisfies Prisma.MediaAssetVersionWhereInput;
const pendingMedia = {
  OR: [
    { dispatchAfter: { not: null } },
    { status: "PENDING", failureStage: null },
  ],
} satisfies Prisma.MediaAssetVersionWhereInput;
const importFailureAudit = {
  action: "catalogue.import.submission_failed",
  result: "FAILURE",
} as const;
const safeCode = z.string().regex(/^[A-Z][A-Z0-9_]{1,79}$/);

export async function catalogueOperationsSummary(staff: StaffContext) {
  requirePermission(staff.roles, PERMISSION.OPERATIONS_READ);
  const { db } = await import("@townhawll/db");
  const now = new Date();
  const [
    imports,
    pending,
    processing,
    dispatchDue,
    deliveryExhausted,
    interrupted,
    failedMedia,
    failedSubmissions,
    controls,
  ] = await Promise.all([
    db.catalogueImportOperation.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    db.mediaAssetVersion.count({
      where: { AND: [mediaScope, pendingMedia] },
    }),
    db.mediaAssetVersion.count({
      where: { ...mediaScope, status: "PROCESSING", dispatchAfter: null },
    }),
    db.mediaAssetVersion.count({
      where: { ...mediaScope, dispatchAfter: { lte: now } },
    }),
    db.mediaAssetVersion.count({
      where: {
        ...mediaScope,
        failureStage: "dispatch",
        failureMessage: "DELIVERY_RETRIES_EXHAUSTED",
      },
    }),
    db.mediaAssetVersion.count({
      where: {
        AND: [
          mediaScope,
          {
            OR: [
              { status: "PROCESSING", claimExpiresAt: { lte: now } },
              {
                status: "DELETING",
                OR: [
                  { claimExpiresAt: null },
                  { claimExpiresAt: { lte: now } },
                ],
              },
            ],
          },
        ],
      },
    }),
    db.mediaAssetVersion.count({ where: { AND: [mediaScope, mediaFailures] } }),
    db.adminAuditEvent.count({
      where: {
        ...importFailureAudit,
        createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60_000) },
      },
    }),
    db.catalogueMediaControl.findMany(),
  ]);
  return {
    imports: Object.fromEntries(
      imports.map(({ status, _count }) => [status, _count._all]),
    ),
    pendingMedia: pending,
    processingMedia: processing,
    dispatchDue,
    deliveryExhausted,
    interrupted,
    failedMedia,
    failedSubmissions,
    switches: Object.entries(catalogueMediaSwitches).map(([key, env]) => {
      const control = controls.find((row) => row.key === key);
      return {
        key,
        paused: control?.paused ?? false,
        revision: control?.revision ?? 0,
        environmentEnabled: mediaSwitchEnabled(process.env[env]),
      };
    }),
  };
}

const filtersSchema = z.object({
  view: z.enum(["media", "imports"]).catch("media"),
  status: z
    .enum(["pending", "running", "failed", "finished"])
    .optional()
    .catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});
const pageSize = 20;

export async function listCatalogueOperations(
  staff: StaffContext,
  input: unknown,
) {
  requirePermission(staff.roles, PERMISSION.OPERATIONS_READ);
  const filters = filtersSchema.parse(input);
  const { db } = await import("@townhawll/db");
  const orderBy = [{ updatedAt: "desc" }, { id: "desc" }] as const;
  return db.$transaction(
    async (tx) => {
      if (filters.view === "imports") {
        const status = {
          pending: "PENDING",
          running: "RUNNING",
          failed: "FAILED",
          finished: "SUCCEEDED",
        } as const;
        const where = filters.status ? { status: status[filters.status] } : {};
        const total = await tx.catalogueImportOperation.count({ where });
        const pages = Math.min(
          10_000,
          Math.max(1, Math.ceil(total / pageSize)),
        );
        const page = Math.min(filters.page, pages);
        const [jobs, failedSubmissions] = await Promise.all([
          tx.catalogueImportOperation.findMany({
            where,
            orderBy: [...orderBy],
            skip: (page - 1) * pageSize,
            take: pageSize,
            select: {
              id: true,
              titleType: true,
              provider: true,
              status: true,
              updatedAt: true,
              attemptCount: true,
              failureCode: true,
              resultTitle: {
                select: { id: true, title: true, deletedAt: true },
              },
            },
          }),
          tx.adminAuditEvent.findMany({
            where: importFailureAudit,
            take: 5,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: {
              id: true,
              targetId: true,
              createdAt: true,
              changes: true,
            },
          }),
        ]);
        return {
          view: "imports" as const,
          filters,
          page,
          pages,
          total,
          jobs: jobs.map(({ failureCode, resultTitle, ...job }) => ({
            ...job,
            resultTitle: resultTitle?.deletedAt ? null : resultTitle,
            failureCode: safeCode.safeParse(failureCode).data,
          })),
          failedSubmissions: failedSubmissions.map(({ changes, ...event }) => ({
            ...event,
            code: z
              .object({ failureCode: z.object({ after: safeCode }) })
              .safeParse(changes).data?.failureCode.after,
          })),
        };
      }
      const states = {
        pending: pendingMedia,
        running: {
          status: { in: ["PROCESSING", "DELETING"] },
          dispatchAfter: null,
        },
        failed: mediaFailures,
        finished: { status: "READY", activatedAt: { not: null } },
      } satisfies Record<string, Prisma.MediaAssetVersionWhereInput>;
      const where = {
        AND: [mediaScope, ...(filters.status ? [states[filters.status]] : [])],
      };
      const total = await tx.mediaAssetVersion.count({ where });
      const pages = Math.min(10_000, Math.max(1, Math.ceil(total / pageSize)));
      const page = Math.min(filters.page, pages);
      const jobs = await tx.mediaAssetVersion.findMany({
        where,
        orderBy: [...orderBy],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          status: true,
          updatedAt: true,
          dispatchAfter: true,
          claimExpiresAt: true,
          failureStage: true,
          failureMessage: true,
          failureRetryable: true,
          activatedAt: true,
          asset: {
            select: {
              purpose: true,
              currentVersionId: true,
              title: { select: { id: true, title: true } },
              season: {
                select: {
                  name: true,
                  series: { select: { id: true, title: true } },
                },
              },
              person: { select: { name: true } },
            },
          },
        },
      });
      const context = await tx.mediaAssetVersion.findMany({
        where: {
          AND: [
            where,
            catalogueArtworkRetryWhere(new Date()),
            { id: { in: jobs.map(({ id }) => id) } },
          ],
        },
        select: { id: true },
      });
      const retryable = new Set(context.map(({ id }) => id));
      return {
        view: "media" as const,
        filters,
        page,
        pages,
        total,
        jobs: jobs.map(({ failureMessage, ...job }) => ({
          ...job,
          failureStage: z
            .string()
            .regex(/^[a-z-]{1,40}$/)
            .safeParse(job.failureStage).data,
          failureCode: safeCode.safeParse(failureMessage).data,
          canRetry: retryable.has(job.id),
        })),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function catalogueProcessorHealth(invoke: typeof fetch = fetch) {
  if (!process.env.MEDIA_PROCESSOR_ORIGIN) return "Not configured";
  const config = mediaProcessorWorkerSchema.safeParse({
    origin: process.env.MEDIA_PROCESSOR_ORIGIN,
    secret: process.env.MEDIA_PROCESSOR_INVOCATION_SECRET,
  });
  if (!config.success) return "Configuration invalid";
  try {
    const response = await invoke(new URL("/health", config.data.origin), {
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(2000),
    });
    await response.body?.cancel();
    return response.status === 200 ? "Reachable" : "Unavailable";
  } catch {
    return "Unavailable";
  }
}

export async function requestOperationalMediaRetry(
  staff: StaffContext,
  operationId: string,
  requestId: string,
  scheduleDispatch?: MediaDispatchScheduler,
) {
  requirePermission(staff.roles, PERMISSION.OPERATIONS_READ);
  requirePermission(staff.roles, PERMISSION.OPERATIONS_RETRY_JOB);
  if (!z.uuid({ version: "v4" }).safeParse(operationId).success)
    return "unavailable";
  const { db } = await import("@townhawll/db");
  const outcome = await db.$transaction(async (tx) => {
    const result = await retryCatalogueArtwork(tx, artworkScope, operationId);
    if (!result) return "paused";
    if (!result.count) return "unavailable";
    await appendAuditEvent(tx, {
      actorId: staff.userId,
      actorRoles: [...staff.roles],
      action: "catalogue.media.retry",
      targetType: "mediaAssetVersion",
      targetId: operationId,
      result: "SUCCESS",
      requestId,
    });
    return "retried";
  });
  if (outcome === "retried")
    scheduleMediaDispatch(db, [operationId], scheduleDispatch);
  return outcome;
}

const switchMutation = z.strictObject({
  key: z.enum(["INGESTION", "PROCESSING", "MAINTENANCE"]),
  paused: z.boolean(),
  revision: z.number().int().min(0).max(2_147_483_646),
  reason: z.string().trim().min(1).max(500),
});

export async function setCatalogueMediaControl(
  staff: StaffContext,
  input: unknown,
  requestId: string,
) {
  requirePermission(staff.roles, PERMISSION.OPERATIONS_READ);
  requirePermission(staff.roles, PERMISSION.SYSTEM_MANAGE_KILL_SWITCHES);
  const parsed = switchMutation.safeParse(input);
  if (!parsed.success) return "invalid";
  const { key, paused, revision, reason } = parsed.data;
  const { db } = await import("@townhawll/db");
  return db.$transaction(async (tx) => {
    const current = await tx.catalogueMediaControl.findUnique({
      where: { key },
    });
    if ((current?.revision ?? 0) !== revision) return "conflict";
    if ((current?.paused ?? false) === paused) return "unchanged";
    const write = current
      ? await tx.catalogueMediaControl.updateMany({
          where: { key, revision },
          data: { paused, revision: { increment: 1 } },
        })
      : await tx.catalogueMediaControl.createMany({
          data: { key, paused },
          skipDuplicates: true,
        });
    if (!write.count) return "conflict";
    await appendAuditEvent(tx, {
      actorId: staff.userId,
      actorRoles: [...staff.roles],
      action: "system.catalogue_media.pause_changed",
      targetType: "catalogueMediaControl",
      targetId: key,
      result: "SUCCESS",
      reason,
      requestId,
      changes: {
        mediaPaused: { before: current?.paused ?? false, after: paused },
      },
    });
    return "updated";
  });
}
