import {
  CommunityRestrictedError,
  requireVerifiedUser,
} from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import { createNotification } from "@townhawll/db/notification-delivery";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import {
  hasBlockingRelationship,
  lockBlockingPair,
} from "@townhawll/db/user-blocking";
import { z } from "zod";

import {
  collectionNotFound,
  collectionViewerId,
  eligibleCollectionOwners,
  readableCollectionWhere,
  shareableCollectionWhere,
  withCollectionOwner,
  type CollectionLookup,
  type CollectionSession,
} from "./collections.ts";
import { canonicalIdSchema } from "./contracts.ts";

export const collectionEngagementSchema = z.strictObject({
  collectionId: canonicalIdSchema,
  enabled: z.boolean(),
});
export type CollectionEngagementInput = z.input<
  typeof collectionEngagementSchema
>;

export class CollectionEngagementError extends Error {
  override name = "CollectionEngagementError";

  constructor(
    readonly code: "OWN_COLLECTION" | "RATE_LIMITED",
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export function collectionEngagementSelect(session: CollectionSession) {
  const viewerId = collectionViewerId(session);
  const own = {
    where: { userId: viewerId ?? "", user: eligibleCollectionOwners() },
    take: viewerId ? 1 : 0,
    select: { collectionId: true },
  } as const;
  return {
    _count: { select: { likes: true } },
    likes: own,
    bookmarks: own,
  } satisfies Prisma.CollectionSelect;
}

export function toCollectionEngagement(
  row: Prisma.CollectionGetPayload<{
    select: ReturnType<typeof collectionEngagementSelect>;
  }>,
) {
  return {
    likeCount: row._count.likes,
    liked: row.likes.length > 0,
    bookmarked: row.bookmarks.length > 0,
  };
}

export async function getCollectionEngagement(
  db: PrismaClient,
  lookup: CollectionLookup,
  session: CollectionSession = null,
) {
  const where = readableCollectionWhere(lookup, session);
  return db.$transaction(
    async (tx) => {
      const row = await tx.collection.findFirst({
        where,
        select: collectionEngagementSelect(session),
      });
      return row ? toCollectionEngagement(row) : null;
    },
    { isolationLevel: "RepeatableRead" },
  );
}

async function withEngagementTarget<T>(
  db: PrismaClient,
  session: CollectionSession,
  raw: CollectionEngagementInput,
  kind: "like" | "bookmark",
  write: (
    tx: Prisma.TransactionClient,
    userId: string,
    input: CollectionEngagementInput,
    target: { ownerId: string | null; source: "COMMUNITY" | "EDITORIAL" },
  ) => Promise<T>,
) {
  const actor = requireVerifiedUser(session);
  const input = collectionEngagementSchema.parse(raw);
  const limit = await takeRateLimit({
    namespace: "collection-engagement:mutation",
    signal: actor.id,
    limit: 30,
    windowSeconds: 60,
  });
  if (!limit.allowed) {
    throw new CollectionEngagementError(
      "RATE_LIMITED",
      "Too many collection changes. Try again shortly.",
      limit.retryAfterSeconds,
    );
  }
  return withCollectionOwner(db, session, async (tx, userId, status) => {
    if (status === "RESTRICTED" && kind === "like" && input.enabled)
      throw new CommunityRestrictedError();

    // Keep the visibility and lifecycle check valid until the write commits.
    await tx.$queryRaw`SELECT id FROM collections WHERE id = ${input.collectionId} FOR SHARE`;
    const target = await tx.collection.findUnique({
      where: { id: input.collectionId, ...shareableCollectionWhere() },
      select: { ownerId: true, source: true },
    });
    if (!target) throw collectionNotFound();
    if (target.ownerId === userId)
      throw new CollectionEngagementError(
        "OWN_COLLECTION",
        "You cannot like or bookmark your own collection.",
      );
    if (target.ownerId) {
      await lockBlockingPair(tx, userId, target.ownerId);
      if (await hasBlockingRelationship(tx, userId, target.ownerId))
        throw collectionNotFound();
    }
    return write(tx, userId, input, target);
  });
}

export function setCollectionLike(
  db: PrismaClient,
  session: CollectionSession,
  input: CollectionEngagementInput,
) {
  return withEngagementTarget(
    db,
    session,
    input,
    "like",
    async (tx, userId, { collectionId, enabled }, target) => {
      const where = { userId, collectionId };
      if (enabled) {
        const { count } = await tx.collectionLike.createMany({
          data: where,
          skipDuplicates: true,
        });
        if (count === 1 && target.source === "COMMUNITY" && target.ownerId)
          await createNotification(tx, {
            type: "COLLECTION_LIKED",
            recipientId: target.ownerId,
            actorId: userId,
            collectionId,
          });
      } else await tx.collectionLike.deleteMany({ where });
      return {
        liked: enabled,
        likeCount: await tx.collectionLike.count({ where: { collectionId } }),
      };
    },
  );
}

export function setCollectionBookmark(
  db: PrismaClient,
  session: CollectionSession,
  input: CollectionEngagementInput,
) {
  return withEngagementTarget(
    db,
    session,
    input,
    "bookmark",
    async (tx, userId, { collectionId, enabled }) => {
      const where = { userId, collectionId };
      if (enabled)
        await tx.collectionBookmark.createMany({
          data: where,
          skipDuplicates: true,
        });
      else await tx.collectionBookmark.deleteMany({ where });
      return { bookmarked: enabled };
    },
  );
}
