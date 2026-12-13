import { takeRateLimit } from "@townhawll/cache";
import { createNotification } from "@townhawll/db/notification-delivery";
import type { PrismaClient } from "@townhawll/db/runtime-client";
import { lockBlockingPair } from "@townhawll/db/user-blocking";
import { publicProfileVisibility } from "@townhawll/profile/public-profile";
import { z } from "zod";

import { lockVerifiedAccount } from "./account-enforcement.ts";
import { requireVerifiedUser } from "./guards.ts";

const followInput = z.strictObject({
  userId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  enabled: z.boolean(),
});

export class UserFollowError extends Error {
  override name = "UserFollowError";
}

export async function setUserFollow(
  db: PrismaClient,
  session: Parameters<typeof requireVerifiedUser>[0],
  raw: z.input<typeof followInput>,
) {
  const { id: followerId } = requireVerifiedUser(session);
  const { userId: followedId, enabled } = followInput.parse(raw);
  if (followerId === followedId)
    throw new UserFollowError("You cannot follow yourself.");
  const limit = await takeRateLimit({
    namespace: "user-follow:mutation",
    signal: followerId,
    limit: 30,
    windowSeconds: 60,
  });
  if (!limit.allowed)
    throw new UserFollowError("Too many follow changes. Try again shortly.");

  return db.$transaction(
    async (tx) => {
      await lockVerifiedAccount(tx, followerId, "community");
      // Use the same unordered pair lock as blocking, which also deletes both follows.
      await lockBlockingPair(tx, followerId, followedId);
      const target = await tx.profile.findFirst({
        where: {
          ...publicProfileVisibility(followerId),
          userId: followedId,
          username: { not: null },
          displayName: { not: null },
        },
        select: { userId: true },
      });
      if (!target) throw new UserFollowError("This profile is unavailable.");
      const pair = { followerId, followedId };
      if (!enabled) {
        await tx.userFollow.deleteMany({ where: pair });
        return { following: false, created: false };
      }
      const { count } = await tx.userFollow.createMany({
        data: pair,
        skipDuplicates: true,
      });
      if (count === 1)
        await createNotification(tx, {
          type: "NEW_FOLLOWER",
          recipientId: followedId,
          actorId: followerId,
        });
      return { following: true, created: count === 1 };
    },
    { isolationLevel: "ReadCommitted" },
  );
}
