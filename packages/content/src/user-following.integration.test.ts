import { randomUUID } from "node:crypto";
import { setUserBlock } from "@townhawll/auth/user-blocking";
import { setUserFollow } from "@townhawll/auth/user-following";
import { takeRateLimit } from "@townhawll/cache";
import {
  getProfileFollowSummary,
  listProfileFollows,
} from "@townhawll/profile/following";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { getProfileActivity } from "./profile-activity.ts";

vi.mock("@townhawll/cache", () => ({ takeRateLimit: vi.fn() }));

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Use a disposable local PostgreSQL test database.");
}

let db: typeof import("@townhawll/db").db;
const fixtures: string[] = [];

async function member(activityPublic = true) {
  const username = `follow_${randomUUID().slice(0, 8)}`;
  const user = await db.user.create({
    data: {
      email: `${username}@example.test`,
      emailVerified: new Date(),
      profile: {
        create: {
          username,
          displayName: username,
          onboardingCompletedAt: new Date(),
          activityPublic,
        },
      },
    },
    select: { id: true, status: true, emailVerified: true },
  });
  fixtures.push(user.id);
  return { user: { ...user, username }, expires: "2099-01-01T00:00:00Z" };
}

describe.skipIf(!enabled)("user following PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
  });
  beforeEach(() => {
    vi.mocked(takeRateLimit).mockReset().mockResolvedValue({
      allowed: true,
      remaining: 4,
      retryAfterSeconds: 60,
    });
  });
  afterEach(async () => {
    const ids = fixtures.splice(0);
    await db.moderationAction.deleteMany({
      where: { targetUserId: { in: ids } },
    });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  });
  afterAll(async () => db?.$disconnect());

  it("creates one unilateral follow under concurrency and removes it idempotently", async () => {
    const [first, second] = await Promise.all([member(), member()]);
    const userId = second.user.id;
    const adds = await Promise.all(
      Array.from({ length: 4 }, () =>
        setUserFollow(db, first, { userId, enabled: true }),
      ),
    );
    expect(adds.filter((result) => result.created)).toHaveLength(1);
    expect(adds.every((result) => result.following)).toBe(true);
    const notice = {
      type: "NEW_FOLLOWER" as const,
      recipientId: userId,
      actorId: first.user.id,
    };
    expect(await db.notification.count({ where: notice })).toBe(1);
    expect(await getProfileFollowSummary(db, userId, first.user.id)).toEqual({
      counts: { followers: 1, following: 0 },
      viewerFollowing: true,
    });
    expect(await getProfileFollowSummary(db, first.user.id, userId)).toEqual({
      counts: { followers: 0, following: 1 },
      viewerFollowing: false,
    });
    expect(await getProfileActivity(db, userId, first)).toMatchObject({
      follow: { counts: { followers: 1, following: 0 }, viewerFollowing: true },
    });
    const removes = await Promise.all(
      Array.from({ length: 3 }, () =>
        setUserFollow(db, first, { userId, enabled: false }),
      ),
    );
    expect(removes).toEqual(
      Array.from({ length: 3 }, () => ({ following: false, created: false })),
    );
    expect(await db.userFollow.count({ where: { followedId: userId } })).toBe(
      0,
    );
    await db.notification.deleteMany({ where: notice });
    expect(await setUserFollow(db, first, { userId, enabled: true })).toEqual({
      following: true,
      created: true,
    });
    expect(await db.notification.count({ where: notice })).toBe(0);
  });

  it("rejects self-follows, invalid or unavailable users, rate limits and ineligible accounts", async () => {
    const [actor, target] = await Promise.all([member(), member()]);
    const input = { userId: target.user.id, enabled: true };
    await expect(setUserFollow(db, null, input)).rejects.toMatchObject({
      name: "AuthenticationRequiredError",
    });
    await expect(
      setUserFollow(
        db,
        { ...actor, user: { ...actor.user, emailVerified: null } },
        input,
      ),
    ).rejects.toMatchObject({ name: "EmailVerificationRequiredError" });
    await expect(
      setUserFollow(db, actor, { ...input, userId: actor.user.id }),
    ).rejects.toThrow("cannot follow yourself");
    await expect(
      db.userFollow.create({
        data: { followerId: actor.user.id, followedId: actor.user.id },
      }),
    ).rejects.toThrow();
    await expect(
      setUserFollow(db, actor, { ...input, userId: "not valid" }),
    ).rejects.toMatchObject({ name: "ZodError" });
    vi.mocked(takeRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    });
    await expect(setUserFollow(db, actor, input)).rejects.toThrow(
      "Too many follow changes",
    );
    await db.profile.update({
      where: { userId: target.user.id },
      data: { onboardingCompletedAt: null },
    });
    await expect(setUserFollow(db, actor, input)).rejects.toThrow(
      "unavailable",
    );
    await db.profile.update({
      where: { userId: target.user.id },
      data: { onboardingCompletedAt: new Date() },
    });
    await db.moderationAction.create({
      data: {
        type: "RESTRICT",
        targetId: actor.user.id,
        targetUserId: actor.user.id,
        reason: "Fixture restriction",
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await expect(setUserFollow(db, actor, input)).rejects.toThrow("restricted");
    await db.moderationAction.create({
      data: {
        type: "BAN",
        targetId: actor.user.id,
        targetUserId: actor.user.id,
        reason: "Fixture ban",
      },
    });
    await expect(setUserFollow(db, actor, input)).rejects.toThrow(
      "unavailable",
    );
    await expect(
      setUserFollow(db, target, { userId: actor.user.id, enabled: true }),
    ).rejects.toThrow("unavailable");
  });

  it("paginates both graphs and applies privacy, viewer blocks and viewer follow state", async () => {
    const [owner, first, second, hidden, viewer] = await Promise.all([
      member(),
      member(),
      member(),
      member(false),
      member(),
    ]);
    const userId = owner.user.id;
    const pageOne = { userId, direction: "followers" as const, pageSize: 1 };
    for (const actor of [first, second, hidden]) {
      await setUserFollow(db, actor, { userId, enabled: true });
      await setUserFollow(db, owner, { userId: actor.user.id, enabled: true });
    }
    await setUserFollow(db, viewer, { userId: second.user.id, enabled: true });
    expect((await getProfileFollowSummary(db, userId))?.counts).toEqual({
      followers: 2,
      following: 2,
    });
    expect((await getProfileFollowSummary(db, userId, userId))?.counts).toEqual(
      { followers: 3, following: 3 },
    );
    const a = await listProfileFollows(db, pageOne, viewer.user.id);
    const b = await listProfileFollows(
      db,
      { ...pageOne, page: 2 },
      viewer.user.id,
    );
    expect(a?.nextPage).toBe(2);
    expect(b?.nextPage).toBeNull();
    expect(
      [...(a?.items ?? []), ...(b?.items ?? [])].sort((left, right) =>
        left.userId.localeCompare(right.userId),
      ),
    ).toEqual(
      [
        {
          userId: first.user.id,
          username: first.user.username,
          displayName: first.user.username,
          avatarUrl: null,
          viewerFollowing: false,
        },
        {
          userId: second.user.id,
          username: second.user.username,
          displayName: second.user.username,
          avatarUrl: null,
          viewerFollowing: true,
        },
      ].sort((left, right) => left.userId.localeCompare(right.userId)),
    );
    await setUserBlock(db, first, { userId: viewer.user.id, enabled: true });
    expect(
      await listProfileFollows(
        db,
        { userId, direction: "following" },
        viewer.user.id,
      ),
    ).toMatchObject({
      items: [{ userId: second.user.id, viewerFollowing: true }],
    });
    await db.profile.update({
      where: { userId },
      data: { activityPublic: false },
    });
    expect(await listProfileFollows(db, pageOne, viewer.user.id)).toBeNull();
    expect(await listProfileFollows(db, pageOne, userId)).not.toBeNull();
    expect(await getProfileFollowSummary(db, userId, first.user.id)).toEqual({
      counts: null,
      viewerFollowing: true,
    });
  });

  it("removes both follows on a block and prevents concurrent or later follows from restoring them", async () => {
    const [first, second] = await Promise.all([member(), member()]);
    const userId = second.user.id;
    const pair = {
      OR: [
        { followerId: first.user.id, followedId: userId },
        { followerId: userId, followedId: first.user.id },
      ],
    };
    await setUserFollow(db, first, { userId, enabled: true });
    await setUserFollow(db, second, { userId: first.user.id, enabled: true });
    expect(await db.userFollow.count({ where: pair })).toBe(2);
    const [block] = await Promise.allSettled([
      setUserBlock(db, first, { userId, enabled: true }),
      setUserFollow(db, second, { userId: first.user.id, enabled: true }),
    ]);
    expect(block.status).toBe("fulfilled");
    expect(await db.userFollow.count({ where: pair })).toBe(0);
    await expect(
      setUserFollow(db, first, { userId, enabled: true }),
    ).rejects.toThrow("unavailable");
    await expect(
      setUserFollow(db, second, { userId: first.user.id, enabled: true }),
    ).rejects.toThrow("unavailable");
    expect(
      await listProfileFollows(
        db,
        { userId, direction: "followers" },
        first.user.id,
      ),
    ).toBeNull();
    await setUserBlock(db, first, { userId, enabled: false });
    expect(await db.userFollow.count({ where: pair })).toBe(0);
    expect(
      await setUserFollow(db, second, { userId: first.user.id, enabled: true }),
    ).toEqual({ following: true, created: true });
  });
});
