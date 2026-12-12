import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { unblockedUserWhere } from "@townhawll/db/user-blocking";
import { z } from "zod";

import { usernameSchema } from "./index.ts";
import { resolveProfileAvatarUrl } from "./avatar.ts";

export interface PublicProfile {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  joinedAt: Date;
}

interface PublicProfileRecord {
  userId: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  avatarObjectKey: string | null;
  bio: string | null;
  user: { createdAt: Date };
}

export interface PublicProfileRepository {
  findByUsername(username: string): Promise<PublicProfileRecord | null>;
}

export const publicProfileVisibility = (viewerId?: string | null) =>
  ({
    onboardingCompletedAt: { not: null },
    user: { ...publicAccountWhere(), ...unblockedUserWhere(viewerId) },
  }) satisfies Prisma.ProfileWhereInput;

async function createPublicProfileRepository(
  viewerId?: string | null,
): Promise<PublicProfileRepository> {
  const { db } = await import("@townhawll/db");

  return {
    findByUsername(username) {
      return db.profile.findFirst({
        where: {
          ...publicProfileVisibility(viewerId),
          username,
        },
        select: {
          userId: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          avatarObjectKey: true,
          bio: true,
          user: { select: { createdAt: true } },
        },
      });
    },
  };
}

const searchInput = z.strictObject({
  query: z.string().trim().max(150),
  limit: z.number().int().min(1).max(30).default(10),
});

export async function searchPublicProfiles(
  db: Pick<PrismaClient, "profile">,
  input: z.input<typeof searchInput>,
  viewerId?: string | null,
) {
  const { query, limit } = searchInput.parse(input);
  if (!query) return [];
  const contains = query.replace(/[\\%_]/g, "\\$&");
  const profiles = await db.profile.findMany({
    where: {
      ...publicProfileVisibility(viewerId),
      username: { not: null },
      displayName: { not: null },
      OR: [
        { username: { contains, mode: "insensitive" } },
        { displayName: { contains, mode: "insensitive" } },
      ],
    },
    orderBy: [{ username: "asc" }, { userId: "asc" }],
    take: limit,
    select: {
      userId: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      avatarObjectKey: true,
    },
  });
  const results = await Promise.all(
    profiles.map(async (profile) => {
      if (!profile.username || !profile.displayName) return null;
      return {
        userId: profile.userId,
        username: profile.username,
        displayName: profile.displayName,
        avatarUrl: await resolveProfileAvatarUrl(profile),
      };
    }),
  );
  return results.filter((profile) => profile !== null);
}

export async function getPublicProfileByUsername(
  requestedUsername: string,
  repository?: PublicProfileRepository,
  viewerId?: string | null,
): Promise<PublicProfile | null> {
  const parsed = usernameSchema.safeParse(requestedUsername);
  if (!parsed.success) return null;

  const resolvedRepository =
    repository ?? (await createPublicProfileRepository(viewerId));
  const record = await resolvedRepository.findByUsername(parsed.data);
  if (!record?.username || !record.displayName) return null;

  return {
    userId: record.userId,
    username: record.username,
    displayName: record.displayName,
    avatarUrl: await resolveProfileAvatarUrl(record),
    bio: record.bio,
    joinedAt: record.user.createdAt,
  };
}

export function isCanonicalProfileUsername(
  requestedUsername: string,
  storedUsername: string,
): boolean {
  return requestedUsername === storedUsername;
}

export function isProfileOwner(
  profileUserId: string,
  viewerUserId: string | null | undefined,
): boolean {
  return profileUserId === viewerUserId;
}

export function getPublicProfilePath(username: string): string {
  return `/u/${encodeURIComponent(username)}`;
}
