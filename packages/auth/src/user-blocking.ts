import { takeRateLimit } from "@townhawll/cache";
import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import type { PrismaClient } from "@townhawll/db/runtime-client";
import { lockBlockingPair } from "@townhawll/db/user-blocking";
import { resolveProfileAvatarUrl } from "@townhawll/profile/avatar";
import { z } from "zod";

import { lockVerifiedAccount } from "./account-enforcement.ts";
import { requireVerifiedUser } from "./guards.ts";

type Session = Parameters<typeof requireVerifiedUser>[0];
const userId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const blockInput = z.strictObject({ userId, enabled: z.boolean() });
const paging = z.strictObject({
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(50).default(20),
});

export class UserBlockError extends Error {
  override name = "UserBlockError";
}

export async function setUserBlock(
  db: PrismaClient,
  session: Session,
  raw: z.input<typeof blockInput>,
) {
  const { id: blockerId } = requireVerifiedUser(session);
  const { userId: blockedId, enabled } = blockInput.parse(raw);
  if (blockerId === blockedId)
    throw new UserBlockError("You cannot block yourself.");
  const limit = await takeRateLimit({
    namespace: "user-block:mutation",
    signal: blockerId,
    limit: 30,
    windowSeconds: 60,
  });
  if (!limit.allowed)
    throw new UserBlockError("Too many changes. Try again shortly.");

  return db.$transaction(
    async (tx) => {
      await lockVerifiedAccount(tx, blockerId);
      await lockBlockingPair(tx, blockerId, blockedId);
      const where = { blockerId, blockedId };
      if (enabled) {
        const existing = await tx.userBlock.findUnique({
          where: { blockerId_blockedId: where },
          select: { blockerId: true },
        });
        if (!existing) {
          const target = await tx.user.findUnique({
            where: {
              id: blockedId,
              ...publicAccountWhere(),
              profile: {
                onboardingCompletedAt: { not: null },
                username: { not: null },
              },
            },
            select: { id: true },
          });
          if (!target) throw new UserBlockError("This profile is unavailable.");
          await tx.userBlock.createMany({ data: where, skipDuplicates: true });
          await tx.userFollow.deleteMany({
            where: {
              OR: [
                { followerId: blockerId, followedId: blockedId },
                { followerId: blockedId, followedId: blockerId },
              ],
            },
          });
        }
      } else {
        await tx.userBlock.deleteMany({ where });
      }
      return { blocked: enabled };
    },
    { isolationLevel: "ReadCommitted" },
  );
}

export async function hasBlockedUser(
  db: Pick<PrismaClient, "userBlock">,
  session: Session,
  rawId: string,
) {
  const { id: blockerId } = requireVerifiedUser(session);
  const blockedId = userId.parse(rawId);
  return Boolean(
    await db.userBlock.findUnique({
      where: { blockerId_blockedId: { blockerId, blockedId } },
      select: { blockerId: true },
    }),
  );
}

export async function listBlockedUsers(
  db: PrismaClient,
  session: Session,
  input: z.input<typeof paging> = {},
) {
  const { id: blockerId } = requireVerifiedUser(session);
  const { page, pageSize } = paging.parse(input);
  const where = { blockerId };
  const [total, rows] = await db.$transaction(
    [
      db.userBlock.count({ where }),
      db.userBlock.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { blockedId: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          blockedId: true,
          blocked: {
            select: {
              profile: {
                select: {
                  username: true,
                  displayName: true,
                  avatarUrl: true,
                  avatarObjectKey: true,
                },
              },
            },
          },
        },
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  const items = await Promise.all(
    rows.map(async ({ blockedId, blocked: { profile } }) => ({
      userId: blockedId,
      username: profile?.username ?? null,
      displayName:
        profile?.displayName ?? profile?.username ?? "Unavailable account",
      avatarUrl: await resolveProfileAvatarUrl(profile ?? {}).catch(() => null),
    })),
  );
  return { items, total, page, pageSize };
}
