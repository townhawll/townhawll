import {
  coverDispatchLimit,
  coverJobLeaseMs,
  coverKeyVersion,
  coverMaxBytes,
  coverMaxPixels,
  coverOriginalKey,
  coverOutputKey,
  lockCoverOwner,
  terminalCoverStates,
} from "@townhawll/db/cover-media";
import type { CoverMediaJob, PrismaClient } from "@townhawll/db/runtime-client";
import { createLogger } from "@townhawll/observability/logger";
import {
  getPrivateStorage,
  type PrivateObjectStorage,
} from "@townhawll/storage";
import sharp from "sharp";
import { sharpTimeoutSeconds, validateSourceImage } from "./source-image.js";

const logger = createLogger("media-processor.covers");
const coverPreset = {
  aspectWidth: 16,
  aspectHeight: 9,
  maxWidth: 1280,
  quality: 85,
} as const;

export async function encodeCover(bytes: Uint8Array) {
  if (bytes.byteLength > coverMaxBytes) return null;
  const source = await validateSourceImage(bytes, coverMaxPixels);
  if (!source.ok || source.raw.width < 320 || source.raw.height < 180)
    return null;
  const { aspectWidth, aspectHeight, maxWidth, quality } = coverPreset;
  const units = Math.floor(
    Math.min(
      source.raw.width / aspectWidth,
      source.raw.height / aspectHeight,
      maxWidth / aspectWidth,
    ),
  );
  return sharp(source.pixels, { raw: source.raw })
    .resize(units * aspectWidth, units * aspectHeight, {
      fit: "cover",
      withoutEnlargement: true,
    })
    .webp({ quality })
    .timeout({ seconds: sharpTimeoutSeconds })
    .toBuffer();
}

export function createCoverMediaServices(
  db: PrismaClient,
  suppliedStorage?: PrivateObjectStorage,
) {
  const storage = async () => suppliedStorage ?? getPrivateStorage();
  const stale = { ok: true, outcome: "STALE", retryable: false } as const;

  async function cleanup(job: CoverMediaJob, resolved: PrivateObjectStorage) {
    const now = new Date();
    if (!job.cleanupAfter || job.cleanupAfter > now) return;
    const next = new Date(Date.now() + 300_000);
    const claimed = await db.coverMediaJob.updateMany({
      where: {
        id: job.id,
        cleanupAfter: job.cleanupAfter,
        state: { in: [...terminalCoverStates] },
      },
      data: { cleanupAfter: next, dispatchAfter: next },
    });
    if (!claimed.count) return;
    try {
      await resolved.deleteObject(coverOriginalKey(job));
      const candidates = new Set([
        job.obsoleteKey,
        ...(job.state === "READY" ? [] : [coverOutputKey(job)]),
      ]);
      for (const key of candidates) {
        if (!key || !coverKeyVersion(job.scope, job.ownerId, key)) continue;
        const [collections, franchises] = await Promise.all([
          db.collection.count({ where: { coverObjectKey: key } }),
          db.franchise.count({ where: { coverObjectKey: key } }),
        ]);
        if (!collections && !franchises) await resolved.deleteObject(key);
      }
      await db.coverMediaJob.updateMany({
        where: { id: job.id, cleanupAfter: next },
        data: { cleanupAfter: null, dispatchAfter: null, obsoleteKey: null },
      });
      await db.coverMediaJob.deleteMany({
        where: { id: job.id, selected: false, cleanupAfter: null },
      });
    } catch {
      logger.warn({ event: "cover.cleanup_deferred", operationId: job.id });
    }
  }

  return {
    async cleanup(signal: AbortSignal, limit = 20) {
      const rows = await db.coverMediaJob.findMany({
        where: {
          state: { in: [...terminalCoverStates] },
          cleanupAfter: { lte: new Date() },
        },
        orderBy: [{ cleanupAfter: "asc" }, { id: "asc" }],
        take: limit,
      });
      if (!rows.length) return;
      const resolved = await storage().catch(() => {
        logger.warn({ event: "cover.cleanup_storage_unavailable" });
        return null;
      });
      if (!resolved) return;
      for (const job of rows) {
        if (signal.aborted) break;
        await cleanup(job, resolved);
      }
    },

    async process(id: string, signal: AbortSignal) {
      const token = crypto.randomUUID();
      const now = new Date();
      const lease = new Date(now.getTime() + coverJobLeaseMs);
      const claimed = await db.coverMediaJob.updateMany({
        where: {
          id,
          selected: true,
          attempts: { lt: coverDispatchLimit },
          OR: [
            { state: "QUEUED" },
            { state: "PROCESSING", leaseUntil: { lte: now } },
          ],
        },
        data: {
          state: "PROCESSING",
          leaseUntil: lease,
          leaseToken: token,
          attempts: { increment: 1 },
          dispatchAfter: lease,
        },
      });
      if (!claimed.count) {
        const job = await db.coverMediaJob.findUnique({ where: { id } });
        if (!job) return stale;
        if (job.cleanupAfter && job.cleanupAfter <= now) {
          await cleanup(job, await storage());
          return stale;
        }
        if (!job.selected || job.state !== "PROCESSING") return stale;
        if (job.leaseUntil && job.leaseUntil > now)
          return {
            ok: false,
            outcome: "FAILED",
            code: "PROCESSING_IN_PROGRESS",
            retryable: true,
          } as const;
        if (job.attempts >= coverDispatchLimit)
          await db.coverMediaJob.updateMany({
            where: {
              id,
              selected: true,
              state: "PROCESSING",
              leaseUntil: { lte: now },
            },
            data: {
              state: "FAILED",
              failureCode: "RETRIES_EXHAUSTED",
              dispatchAfter: now,
              cleanupAfter: now,
            },
          });
        return stale;
      }
      const job = await db.coverMediaJob.findUniqueOrThrow({ where: { id } });
      const claim = {
        id,
        selected: true,
        state: "PROCESSING" as const,
        leaseToken: token,
      };
      const output = coverOutputKey(job);

      async function failure(code: string, retry: boolean) {
        const retryable = retry && job.attempts < coverDispatchLimit;
        const changed = await db.coverMediaJob.updateMany({
          where: claim,
          data: {
            state: retryable ? "QUEUED" : "FAILED",
            leaseUntil: null,
            leaseToken: null,
            failureCode: retryable ? null : code,
            dispatchAfter: retryable
              ? new Date(Date.now() + 60_000)
              : new Date(),
            cleanupAfter: retryable ? null : new Date(),
          },
        });
        if (!changed.count) return stale;
        return { ok: false, outcome: "FAILED", code, retryable } as const;
      }

      try {
        const resolved = await storage();
        signal.throwIfAborted();
        const existing = await resolved.readObject(output);
        if (!existing) {
          const source = await resolved.readObject(coverOriginalKey(job));
          if (!source) return failure("COVER_SOURCE_UNAVAILABLE", true);
          const bytes = await encodeCover(source.body);
          if (!bytes) return failure("INVALID_COVER_IMAGE", false);
          signal.throwIfAborted();
          await resolved.uploadObject({
            key: output,
            body: bytes,
            contentType: "image/webp",
            cacheControl: "private, no-store",
            signal,
          });
        } else if (existing.contentType !== "image/webp") {
          return failure("INVALID_COVER_OUTPUT", false);
        }
        signal.throwIfAborted();

        const activated = await db.$transaction(async (tx) => {
          const owner = await lockCoverOwner(tx, job);
          const now = new Date();
          const changed = await tx.coverMediaJob.updateMany({
            where: { ...claim, leaseUntil: { gt: now } },
            data: {
              state: owner ? "READY" : "CANCELLED",
              selected: Boolean(owner),
              dispatchAfter: now,
              leaseUntil: null,
              leaseToken: null,
              cleanupAfter: now,
              obsoleteKey: owner?.coverObjectKey ?? null,
            },
          });
          if (!changed.count || !owner) return false;
          if (job.scope === "collections") {
            await tx.collection.update({
              where: { id: job.ownerId },
              data: { coverObjectKey: output },
            });
          } else {
            await tx.$executeRaw`UPDATE franchises SET cover_object_key = ${output},
              updated_at = GREATEST(clock_timestamp(), updated_at + INTERVAL '1 millisecond')
              WHERE id = ${job.ownerId}`;
          }
          return true;
        });
        const settled = await db.coverMediaJob.findUnique({ where: { id } });
        if (settled) await cleanup(settled, resolved).catch(() => undefined);
        return activated
          ? ({ ok: true, outcome: "ACTIVATED", retryable: false } as const)
          : stale;
      } catch {
        return failure("COVER_PROCESSING_UNAVAILABLE", true);
      }
    },
  };
}
