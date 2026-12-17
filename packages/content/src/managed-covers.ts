import {
  coverJobLeaseMs,
  coverKeyVersion,
  coverMaxBytes,
  coverOriginalKey,
  scheduleCoverDisposal,
  supersedeCoverJob,
} from "@townhawll/db/cover-media";
import type { CoverMediaScope, Prisma } from "@townhawll/db/runtime-client";
import {
  getPrivateStorage,
  type PrivateObjectStorage,
} from "@townhawll/storage";
import { validateImageBytes } from "@townhawll/storage/validation";

export { coverMaxBytes };
type Scope = CoverMediaScope;
export interface CoverImage {
  bytes: Uint8Array;
  claimedContentType?: string;
}
export type CoverRow = { id: string; coverObjectKey: string | null };
export type CoverAccess = <T>(
  id: string,
  work: (
    tx: Prisma.TransactionClient,
    row: { coverObjectKey: string | null },
  ) => Promise<T>,
) => Promise<T>;
export type CoverAudit = (
  tx: Prisma.TransactionClient,
  id: string,
  hasCover: boolean,
) => Promise<unknown>;

export class CoverTargetUnavailableError extends Error {
  override name = "CoverTargetUnavailableError";
}

type CoverTarget = {
  scope: Scope;
  access: CoverAccess;
  write: (
    tx: Prisma.TransactionClient,
    id: string,
    key: string | null,
  ) => Promise<unknown>;
};
export function managedCoverUrl(
  scope: Scope,
  row: CoverRow,
  apiScope: string = scope,
) {
  const version = coverKeyVersion(scope, row.id, row.coverObjectKey);
  return version
    ? `/api/${apiScope}/${encodeURIComponent(row.id)}/cover?v=${version}`
    : null;
}

export async function replaceManagedCover(
  target: CoverTarget,
  id: string,
  input: CoverImage,
  storage?: PrivateObjectStorage,
  audit?: CoverAudit,
) {
  const image = validateImageBytes({ ...input, maxBytes: coverMaxBytes });
  const resolved = storage ?? (await getPrivateStorage());
  const owner = { scope: target.scope, ownerId: id };
  const job = await target.access(id, async (tx) => {
    await supersedeCoverJob(tx, owner);
    return tx.coverMediaJob.create({
      data: {
        ...owner,
        id: crypto.randomUUID(),
        leaseUntil: new Date(Date.now() + coverJobLeaseMs),
      },
    });
  });

  try {
    await resolved.uploadObject({
      key: coverOriginalKey(job),
      body: image.bytes,
      contentType: image.contentType,
      signal: AbortSignal.timeout(60_000),
      cacheControl: "private, no-store",
    });
  } catch (error) {
    await target
      .access(id, (tx) =>
        tx.coverMediaJob.updateMany({
          where: { id: job.id, selected: true, state: "STAGING" },
          data: {
            state: "FAILED",
            failureCode: "UPLOAD_INTERRUPTED",
            cleanupAfter: new Date(),
            dispatchAfter: new Date(),
          },
        }),
      )
      .catch(() => undefined);
    throw error;
  }

  await target.access(id, async (tx) => {
    const queued = await tx.coverMediaJob.updateMany({
      where: { id: job.id, selected: true, state: "STAGING" },
      data: { state: "QUEUED", leaseUntil: null, dispatchAfter: new Date() },
    });
    if (queued.count) await audit?.(tx, id, true);
  });
  return { queued: true, jobId: job.id } as const;
}

export async function removeManagedCover(
  target: CoverTarget,
  id: string,
  audit?: CoverAudit,
  cancelOnly = false,
) {
  return target.access(id, async (tx, { coverObjectKey }) => {
    const owner = { scope: target.scope, ownerId: id };
    await supersedeCoverJob(tx, owner);
    if (cancelOnly)
      return {
        removed: false,
        coverUrl: managedCoverUrl(target.scope, { id, coverObjectKey }),
      };
    if (coverObjectKey) {
      await target.write(tx, id, null);
      await scheduleCoverDisposal(tx, owner, coverObjectKey);
    }
    await audit?.(tx, id, false);
    return { removed: coverObjectKey !== null, coverUrl: null };
  });
}

export function readCoverProgress(
  scope: Scope,
  id: string,
  access: CoverAccess,
) {
  return access(id, (tx) =>
    tx.coverMediaJob.findFirst({
      where: { scope, ownerId: id, selected: true },
      select: { id: true, state: true, failureCode: true },
    }),
  );
}

export async function readManagedCover(
  scope: Scope,
  row: CoverRow | null,
  storage?: PrivateObjectStorage,
) {
  if (
    !row?.coverObjectKey ||
    !coverKeyVersion(scope, row.id, row.coverObjectKey)
  )
    return null;
  const object = await (storage ?? (await getPrivateStorage())).readObject(
    row.coverObjectKey,
  );
  return object?.contentType === "image/webp" ? object : null;
}
