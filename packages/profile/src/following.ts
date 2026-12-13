import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";

import { resolveProfileAvatarUrl } from "./avatar.ts";
import { publicProfileVisibility } from "./public-profile.ts";

const query = z.strictObject({
  userId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  direction: z.enum(["followers", "following"]),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(50).default(20),
});
export type ProfileFollowQuery = z.input<typeof query>;

function visibleProfile(viewerId?: string | null) {
  return {
    ...publicProfileVisibility(viewerId),
    username: { not: null },
    displayName: { not: null },
  } satisfies Prisma.ProfileWhereInput;
}

function visibleMember(ownerId: string, viewerId?: string | null) {
  return {
    profile: {
      ...visibleProfile(viewerId),
      ...(viewerId !== ownerId && {
        OR: [
          { activityPublic: true },
          ...(viewerId ? [{ userId: viewerId }] : []),
        ],
      }),
    },
  } satisfies Prisma.UserWhereInput;
}

function viewerFollows(viewerId?: string | null) {
  return {
    where: { followerId: viewerId ?? "" },
    take: viewerId ? 1 : 0,
    select: { followerId: true },
  } satisfies Prisma.User$followersArgs;
}

export function profileFollowSelect(ownerId: string, viewerId?: string | null) {
  const member = visibleMember(ownerId, viewerId);
  return {
    _count: {
      select: {
        followers: { where: { follower: member } },
        following: { where: { followed: member } },
      },
    },
    followers: viewerFollows(viewerId),
  } satisfies Prisma.UserSelect;
}

export function toProfileFollowSummary(
  row: Prisma.UserGetPayload<{
    select: ReturnType<typeof profileFollowSelect>;
  }>,
  publicGraph: boolean,
) {
  return {
    counts: publicGraph ? row._count : null,
    viewerFollowing: row.followers.length > 0,
  };
}

export async function getProfileFollowSummary(
  db: Pick<PrismaClient, "profile">,
  userId: string,
  viewerId?: string | null,
) {
  const row = await db.profile.findFirst({
    where: { ...visibleProfile(viewerId), userId },
    select: {
      activityPublic: true,
      user: { select: profileFollowSelect(userId, viewerId) },
    },
  });
  return row
    ? toProfileFollowSummary(
        row.user,
        row.activityPublic || userId === viewerId,
      )
    : null;
}

export async function listProfileFollows(
  db: PrismaClient,
  raw: ProfileFollowQuery,
  viewerId?: string | null,
) {
  const { userId, direction, page, pageSize } = query.parse(raw);
  const member = visibleMember(userId, viewerId);
  const incoming = direction === "followers";
  const where: Prisma.UserFollowWhereInput = incoming
    ? { followedId: userId, follower: member }
    : { followerId: userId, followed: member };
  const select = {
    id: true,
    profile: {
      select: {
        username: true,
        displayName: true,
        avatarUrl: true,
        avatarObjectKey: true,
      },
    },
    followers: viewerFollows(viewerId),
  } satisfies Prisma.UserSelect;
  const result = await db.$transaction(
    async (tx) => {
      const owner = await tx.profile.findFirst({
        where: {
          ...visibleProfile(viewerId),
          userId,
          ...(viewerId !== userId && { activityPublic: true }),
        },
        select: { userId: true },
      });
      if (!owner) return null;
      const args = {
        where,
        orderBy: [
          { createdAt: "desc" },
          incoming ? { followerId: "asc" } : { followedId: "asc" },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize + 1,
      } satisfies Prisma.UserFollowFindManyArgs;
      return incoming
        ? (
            await tx.userFollow.findMany({
              ...args,
              select: { follower: { select } },
            })
          ).map(({ follower }) => follower)
        : (
            await tx.userFollow.findMany({
              ...args,
              select: { followed: { select } },
            })
          ).map(({ followed }) => followed);
    },
    { isolationLevel: "RepeatableRead" },
  );
  if (!result) return null;

  const items = await Promise.all(
    result.slice(0, pageSize).map(async (user) => {
      const { profile } = user;
      if (!profile?.username || !profile.displayName) return null;
      return {
        userId: user.id,
        username: profile.username,
        displayName: profile.displayName,
        avatarUrl: await resolveProfileAvatarUrl(profile).catch(() => null),
        viewerFollowing: user.followers.length > 0,
      };
    }),
  );
  return {
    items: items.filter((item) => item !== null),
    nextPage: result.length > pageSize && page < 100_000 ? page + 1 : null,
  };
}
