import type {
  CoverMediaScope,
  Prisma,
  PrismaClient,
} from "@townhawll/db/runtime-client";

type CoverOwner = { scope: CoverMediaScope; ownerId: string };
type DispatchDb = Pick<PrismaClient, "coverMediaJob">;
export const coverMaxBytes = 5 * 1024 * 1024;
export const coverMaxPixels = 16_000_000;
export const coverJobLeaseMs = 180_000;
export const coverDispatchLimit = 5;
const coverRecoveryMs = 300_000;
export const terminalCoverStates = ["READY", "FAILED", "CANCELLED"] as const;

export function coverPrefix(scope: CoverMediaScope, ownerId: string) {
  return `private/${scope}/${ownerId}/cover`;
}

export function coverOriginalKey(job: CoverOwner & { id: string }) {
  return `private/cover-staging/${job.scope}/${job.ownerId}/${job.id}.source`;
}

export function coverOutputKey(job: CoverOwner & { id: string }) {
  return `${coverPrefix(job.scope, job.ownerId)}/${job.id}.webp`;
}

export function coverKeyVersion(
  scope: CoverMediaScope,
  ownerId: string,
  key: string | null,
) {
  const prefix = `${coverPrefix(scope, ownerId)}/`;
  const tail = key?.startsWith(prefix) ? key.slice(prefix.length) : "";
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/.test(
    tail,
  )
    ? tail.slice(0, -5)
    : null;
}

// Call while holding the same entity lock used by activation.
export async function supersedeCoverJob(
  tx: Prisma.TransactionClient,
  owner: CoverOwner,
) {
  const cleanupAfter = new Date(Date.now() + coverRecoveryMs);
  await tx.coverMediaJob.updateMany({
    where: {
      ...owner,
      selected: true,
      state: { in: ["STAGING", "QUEUED", "PROCESSING"] },
    },
    data: {
      selected: false,
      state: "CANCELLED",
      dispatchAfter: cleanupAfter,
      cleanupAfter,
    },
  });
  await tx.coverMediaJob.updateMany({
    where: { ...owner, selected: true },
    data: { selected: false },
  });
  await tx.coverMediaJob.deleteMany({
    where: {
      ...owner,
      selected: false,
      cleanupAfter: null,
      state: { in: [...terminalCoverStates] },
    },
  });
}

export async function scheduleCoverDisposal(
  tx: Prisma.TransactionClient,
  owner: CoverOwner,
  key: string | null,
) {
  if (!coverKeyVersion(owner.scope, owner.ownerId, key)) return;
  await tx.coverMediaJob.create({
    data: {
      id: crypto.randomUUID(),
      ...owner,
      state: "CANCELLED",
      selected: false,
      obsoleteKey: key,
      cleanupAfter: new Date(),
      dispatchAfter: new Date(),
    },
  });
}

export async function lockCoverOwner(
  tx: Prisma.TransactionClient,
  { scope, ownerId }: CoverOwner,
) {
  if (scope === "collections") {
    await tx.$queryRaw`SELECT id FROM collections WHERE id = ${ownerId} FOR UPDATE`;
    return tx.collection.findUnique({
      where: { id: ownerId, deletedAt: null, moderationHiddenAt: null },
      select: { coverObjectKey: true, ownerId: true },
    });
  }
  await tx.$queryRaw`SELECT id FROM franchises WHERE id = ${ownerId} FOR UPDATE`;
  const row = await tx.franchise.findUnique({
    where: { id: ownerId, archivedAt: null },
    select: { coverObjectKey: true },
  });
  return row ? { ...row, ownerId: null } : null;
}

export async function dispatchCoverMedia(
  db: DispatchDb,
  publish: (id: string) => Promise<void>,
  operationIds?: string[],
) {
  const now = new Date();
  if (!operationIds)
    await db.coverMediaJob.updateMany({
      where: { state: "STAGING", leaseUntil: { lte: now } },
      data: {
        state: "FAILED",
        failureCode: "UPLOAD_INTERRUPTED",
        cleanupAfter: now,
        dispatchAfter: now,
      },
    });
  const rows = await db.coverMediaJob.findMany({
    where: {
      dispatchAfter: { lte: now },
      ...(operationIds
        ? {
            id: { in: operationIds },
            selected: true,
            state: "QUEUED",
          }
        : {
            OR: [
              { selected: true, state: { in: ["QUEUED", "PROCESSING"] } },
              {
                state: { in: [...terminalCoverStates] },
                cleanupAfter: { lte: now },
              },
            ],
          }),
    },
    orderBy: [{ dispatchAfter: "asc" }, { id: "asc" }],
    take: operationIds ? operationIds.length : 10,
    select: { id: true, dispatchAfter: true },
  });
  let published = 0,
    deferred = 0;
  for (const row of rows) {
    const publishedUntil = new Date(Date.now() + coverRecoveryMs);
    const claim = await db.coverMediaJob.updateMany({
      where: { id: row.id, dispatchAfter: row.dispatchAfter },
      data: { dispatchAfter: publishedUntil },
    });
    if (!claim.count) continue;
    // Keep a future dispatch until the processor settles the job. This also
    // recovers a lost queue message or a Worker that stopped mid-delivery.
    try {
      await publish(row.id);
      published++;
    } catch {
      deferred++;
      await db.coverMediaJob.updateMany({
        where: { id: row.id, dispatchAfter: publishedUntil },
        data: { dispatchAfter: new Date(Date.now() + 60_000) },
      });
    }
  }
  return { published, deferred };
}

export async function failCoverDelivery(
  db: DispatchDb,
  id: string,
  code: string,
) {
  await db.coverMediaJob.updateMany({
    where: {
      id,
      selected: true,
      OR: [
        { state: "QUEUED" },
        { state: "PROCESSING", leaseUntil: { lte: new Date() } },
      ],
    },
    data: {
      state: "FAILED",
      failureCode: code,
      dispatchAfter: new Date(),
      cleanupAfter: new Date(),
    },
  });
}
