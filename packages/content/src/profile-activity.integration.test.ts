import { randomUUID } from "node:crypto";
import { updateBasicProfile } from "@townhawll/profile/repository";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getProfileActivity } from "./profile-activity.ts";
import { listUserLibrary } from "./user-library.ts";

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

async function member(activityPublic?: boolean) {
  const username = "member_" + randomUUID().slice(0, 8);
  const email = `${username}@example.test`;
  const user = await db.user.create({
    data: {
      email,
      emailVerified: new Date(),
      profile: {
        create: {
          username,
          displayName: "Profile fixture",
          onboardingCompletedAt: new Date(),
          ...(activityPublic !== undefined && { activityPublic }),
        },
      },
    },
    select: { id: true, emailVerified: true, status: true },
  });
  return {
    email,
    session: {
      user: { ...user, username },
      expires: "2099-01-01T00:00:00.000Z",
    },
  };
}

function title(
  type: "GAME" | "MOVIE" | "SERIES",
  publicationStatus: "PUBLISHED" | "DRAFT" | "ARCHIVED" = "PUBLISHED",
  deletedAt: Date | null = null,
) {
  return db.title.create({
    data: {
      title: "Catalogue fixture",
      slug: `profile-${randomUUID()}`,
      type,
      publicationStatus,
      reviewStatus: "APPROVED",
      deletedAt,
      ...(type === "GAME"
        ? { game: { create: {} } }
        : type === "MOVIE"
          ? { movie: { create: {} } }
          : { series: { create: {} } }),
    },
    select: { id: true },
  });
}

describe.skipIf(!enabled)("public profile PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("defaults to public activity and lets the owner make it private", async () => {
    const owner = await member();
    const stranger = await member();
    const userId = owner.session.user.id;
    const { id: titleId } = await title("GAME");
    await db.libraryEntry.create({
      data: { userId, titleId, status: "PLAYING" },
    });
    expect(
      await getProfileActivity(db, userId, null, { tab: "library" }),
    ).toMatchObject({
      access: "visible",
      activityPublic: true,
      owner: false,
      data: { stats: { tracked: 1 } },
    });
    const details = { displayName: "Profile fixture", bio: "" };
    expect(
      await updateBasicProfile(userId, { ...details, activityPublic: false }),
    ).toEqual({ status: "saved" });
    for (const tab of ["overview", "library", "ratings", "reviews"] as const) {
      expect(await getProfileActivity(db, userId, null, { tab })).toEqual({
        access: "private",
        follow: { counts: null, viewerFollowing: false },
      });
      expect(
        await getProfileActivity(db, userId, stranger.session, { tab }),
      ).toEqual({
        access: "private",
        follow: { counts: null, viewerFollowing: false },
      });
      const response = await getProfileActivity(db, userId, owner.session, {
        tab,
      });
      expect(response).toMatchObject({
        access: "visible",
        activityPublic: false,
        owner: true,
        data: { tab, stats: { tracked: 1, rated: 0, reviews: 0 } },
      });
      expect(JSON.stringify(response)).not.toContain(owner.email);
    }
    expect(
      await updateBasicProfile(userId, { ...details, activityPublic: true }),
    ).toEqual({ status: "saved" });
    expect(await getProfileActivity(db, userId)).toMatchObject({
      access: "visible",
      activityPublic: true,
    });
    await db.user.update({
      where: { id: userId },
      data: { status: "SUSPENDED" },
    });
    expect(await getProfileActivity(db, userId, owner.session)).toBeNull();
  });

  it("uses only visible titles for counts, previews, and recent recorded activity", async () => {
    const owner = await member(true);
    const userId = owner.session.user.id;
    const [playing, owned, draft, archived, deleted] = await Promise.all([
      title("GAME"),
      title("GAME"),
      title("GAME", "DRAFT"),
      title("GAME", "ARCHIVED"),
      title("GAME", "PUBLISHED", new Date()),
    ]);
    const hidden = [draft.id, archived.id, deleted.id];
    const activeDate = new Date("2026-12-02T10:00:00Z");
    for (const titleId of [playing.id, ...hidden]) {
      await db.libraryEntry.create({
        data: { userId, titleId, status: "PLAYING", updatedAt: activeDate },
      });
      await db.rating.create({
        data: { userId, titleId, category: "HOOKED", updatedAt: activeDate },
      });
      await db.review.create({
        data: {
          userId,
          titleId,
          text: "Review",
          createdAt: activeDate,
          updatedAt: activeDate,
        },
      });
    }
    await db.libraryEntry.create({
      data: { userId, titleId: owned.id, owned: true },
    });
    const response = await getProfileActivity(db, userId);
    expect(response).toMatchObject({
      owner: false,
      data: {
        stats: { tracked: 1, rated: 1, reviews: 1 },
        playing: [{ title: { id: playing.id } }],
        recentlyTracked: [{ title: { id: playing.id } }],
        ratings: [{ title: { id: playing.id }, rating: { label: "Hooked" } }],
        reviews: [{ title: { id: playing.id }, edited: false }],
      },
    });
    const json = JSON.stringify(response);
    for (const id of [...hidden, owned.id, userId, owner.email])
      expect(json).not.toContain(id);
    expect(
      response?.access === "visible" &&
        response.data.tab === "overview" &&
        response.data.recentActivity,
    ).toHaveLength(3);
    const library = await getProfileActivity(db, userId, null, {
      tab: "library",
      ownedOnly: true,
    });
    expect(library).toMatchObject({
      data: { items: [{ title: { id: owned.id }, owned: true, status: null }] },
    });
    await db.profile.update({
      where: { userId },
      data: { activityPublic: false },
    });
    expect(await getProfileActivity(db, userId)).toEqual({
      access: "private",
      follow: { counts: null, viewerFollowing: false },
    });
  });

  it("filters and paginates library and rating results", async () => {
    const { session } = await member(true);
    const userId = session.user.id;
    const titles = await Promise.all(
      Array.from({ length: 13 }, () => title("MOVIE")),
    );
    for (const { id } of titles) {
      await db.libraryEntry.create({
        data: { userId, titleId: id, status: "WATCHED" },
      });
      await db.rating.create({
        data: { userId, titleId: id, category: "HOOKED" },
      });
    }
    const library = await getProfileActivity(db, userId, null, {
      tab: "library",
      kind: "MOVIE",
      status: "WATCHED",
      page: 2,
    });
    expect(library).toMatchObject({
      data: {
        paging: { pageCount: 2, page: 2, total: 13 },
        items: [{ status: "WATCHED" }],
      },
    });
    const ratings = await getProfileActivity(db, userId, null, {
      tab: "ratings",
      kind: "MOVIE",
      category: "HOOKED",
      page: 2,
    });
    expect(ratings).toMatchObject({
      data: {
        paging: { pageCount: 2, page: 2, total: 13 },
        items: [{ rating: { category: "HOOKED" } }],
      },
    });
    for (const query of [
      { tab: "library", kind: "GAME" },
      { tab: "ratings", category: "ON_EDGE" },
    ] as const) {
      expect(await getProfileActivity(db, userId, null, query)).toMatchObject({
        data: { items: [] },
      });
    }
  });

  it("shows only the library owner's live rating on visible library cards", async () => {
    const owner = await member(true);
    const viewer = await member();
    const userId = owner.session.user.id;
    const [tracked, owned, ratedOnly, archived] = await Promise.all([
      title("GAME"),
      title("GAME"),
      title("GAME"),
      title("GAME", "ARCHIVED"),
    ]);
    const titleId = tracked.id;
    await db.libraryEntry.createMany({
      data: [
        { userId, titleId, status: "PLAYING" },
        { userId, titleId: owned.id, owned: true },
        { userId, titleId: archived.id, status: "PLAYING" },
      ],
    });
    await db.rating.createMany({
      data: [
        { userId, titleId, category: "HOOKED" },
        { userId, titleId: ratedOnly.id, category: "ON_EDGE" },
        { userId, titleId: archived.id, category: "HOOKED" },
        { userId: viewer.session.user.id, titleId, category: "TRAIN_WRECK" },
        {
          userId: viewer.session.user.id,
          titleId: owned.id,
          category: "HOOKED",
        },
      ],
    });
    const checkLibraries = async (category: "HOOKED" | "ON_EDGE" | null) => {
      const expected = new Map([
        [titleId, category],
        [owned.id, null],
      ]);
      const library = await listUserLibrary(db, owner.session);
      expect(library.total).toBe(2);
      expect(
        new Map(
          library.items.map(({ title, rating }) => [
            title.id,
            rating?.category ?? null,
          ]),
        ),
      ).toEqual(expected);

      const profile = await getProfileActivity(db, userId, viewer.session, {
        tab: "library",
      });
      if (profile?.access !== "visible" || profile.data.tab !== "library")
        throw new Error("Expected a visible profile library.");
      expect(profile.owner).toBe(false);
      expect(profile.data.paging.total).toBe(2);
      expect(
        new Map(
          profile.data.items.map(({ title, rating }) => [
            title.id,
            rating?.category ?? null,
          ]),
        ),
      ).toEqual(expected);
    };
    const where = {
      userId_titleId_seasonKey: { userId, titleId, seasonKey: "" },
    };
    await checkLibraries("HOOKED");
    await db.rating.update({ where, data: { category: "ON_EDGE" } });
    await checkLibraries("ON_EDGE");
    await db.rating.delete({ where });
    await checkLibraries(null);
    await db.profile.update({
      where: { userId },
      data: { activityPublic: false },
    });
    expect(
      await getProfileActivity(db, userId, viewer.session, { tab: "library" }),
    ).toEqual({
      access: "private",
      follow: { counts: null, viewerFollowing: false },
    });
  });

  it("keeps spoiler protection, associates reviews with the live rating, and supports empty profiles", async () => {
    const { session } = await member(true);
    const userId = session.user.id;
    expect(await getProfileActivity(db, userId)).toMatchObject({
      data: {
        stats: { tracked: 0, rated: 0, reviews: 0 },
        playing: [],
        ratings: [],
        reviews: [],
        recentActivity: [],
      },
    });
    const { id: titleId } = await title("SERIES");
    const preview = "Content. ".repeat(20);
    const spoilerSuffix = "Spoiler after the preview.";
    await db.review.create({
      data: {
        userId,
        titleId,
        text: preview + spoilerSuffix,
        spoiler: true,
        createdAt: new Date("2026-12-01"),
        updatedAt: new Date("2026-12-02"),
      },
    });
    await db.rating.create({ data: { userId, titleId, category: "ON_EDGE" } });
    const result = await getProfileActivity(db, userId, null, {
      tab: "reviews",
    });
    expect(result).toMatchObject({
      data: {
        items: [
          {
            title: { id: titleId },
            text: null,
            spoilerPreview: preview,
            spoiler: true,
            edited: true,
            rating: { category: "ON_EDGE" },
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain(spoilerSuffix);
    await db.rating.delete({
      where: { userId_titleId_seasonKey: { userId, titleId, seasonKey: "" } },
    });
    expect(
      await getProfileActivity(db, userId, null, { tab: "reviews" }),
    ).toMatchObject({ data: { items: [{ rating: null }] } });
  });
});
