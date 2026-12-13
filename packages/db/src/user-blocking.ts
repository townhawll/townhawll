import type { Prisma, PrismaClient } from "../generated/prisma/client.ts";
import { publicAccountWhere } from "./account-enforcement.ts";

export function publicProfileVisibility(viewerId?: string | null) {
  return {
    onboardingCompletedAt: { not: null },
    user: { ...publicAccountWhere(), ...unblockedUserWhere(viewerId) },
  } satisfies Prisma.ProfileWhereInput;
}

export function unblockedUserWhere(
  viewerId?: string | null,
): Prisma.UserWhereInput {
  if (!viewerId) return {};
  return {
    blocksInitiated: { none: { blockedId: viewerId } },
    blocksReceived: { none: { blockerId: viewerId } },
  };
}

export async function hasBlockingRelationship(
  db: Pick<PrismaClient, "userBlock">,
  viewerId: string,
  otherId: string,
) {
  return Boolean(
    await db.userBlock.findFirst({
      where: {
        OR: [
          { blockerId: viewerId, blockedId: otherId },
          { blockerId: otherId, blockedId: viewerId },
        ],
      },
      select: { blockerId: true },
    }),
  );
}

// Serialize writes between the same two accounts in either direction.
export async function lockBlockingPair(
  tx: Prisma.TransactionClient,
  first: string,
  second: string,
) {
  const key = `user-block:${[first, second].sort().join(":")}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}
