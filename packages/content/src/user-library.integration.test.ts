import { randomUUID } from "node:crypto";
import type { Prisma } from "@townhawll/db/runtime-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  getPublicTitleInterestCount,
  getTitleLibraryState,
  listUserLibrary,
  setGameOwnership,
  setLibraryStatus,
} from "./user-library.ts";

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
const published = {
  publicationStatus: "PUBLISHED",
  reviewStatus: "APPROVED",
} as const;

async function account(emailVerified: Date | null = new Date()) {
  const user = await db.user.create({
    data: { email: `library-${randomUUID()}@example.test`, emailVerified },
    select: { id: true, emailVerified: true, status: true },
  });
  return {
    user: { ...user, username: null },
    expires: "2099-01-01T00:00:00.000Z",
  };
}

function title(data: Prisma.TitleCreateInput) {
  return db.title.create({
    data: { ...published, ...data },
    select: { id: true },
  });
}

function game(data: Partial<Prisma.TitleCreateInput> = {}) {
  return title({
    title: "Library game",
    slug: `library-${randomUUID()}`,
    type: "GAME",
    game: { create: {} },
    ...data,
  });
}

describe.skipIf(!enabled)("user library", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("counts current public interest for upcoming titles without exposing private activity", async () => {
    const [viewer, privateViewer, bannedViewer, upcoming, movie] =
      await Promise.all([
        account(),
        account(),
        account(),
        game({ game: { create: { releaseStatus: "UPCOMING" } } }),
        title({
          title: "Planned movie",
          slug: `interest-${randomUUID()}`,
          type: "MOVIE",
          movie: { create: { status: "PLANNED" } },
        }),
      ]);
    const userIds = [
      viewer.user.id,
      privateViewer.user.id,
      bannedViewer.user.id,
    ];
    try {
      await db.profile.createMany({
        data: userIds.map((userId) => ({
          userId,
          activityPublic: userId !== privateViewer.user.id,
        })),
      });
      await db.user.update({
        where: { id: bannedViewer.user.id },
        data: { status: "BANNED" },
      });
      await db.libraryEntry.createMany({
        data: userIds.map((userId) => ({
          userId,
          titleId: movie.id,
          status: "INTERESTED_IN",
        })),
      });
      expect(await getPublicTitleInterestCount(db, movie.id)).toBe(1);
      await setLibraryStatus(db, viewer, { titleId: movie.id, status: null });
      expect(await getPublicTitleInterestCount(db, movie.id)).toBe(0);
      await setGameOwnership(db, viewer, { titleId: upcoming.id, owned: true });
      expect(await getPublicTitleInterestCount(db, upcoming.id)).toBe(0);
      await setLibraryStatus(db, viewer, {
        titleId: upcoming.id,
        status: "WANT_TO_PLAY",
      });
      expect(await getPublicTitleInterestCount(db, upcoming.id)).toBe(1);
      await db.title.update({
        where: { id: movie.id },
        data: { publicationStatus: "DRAFT" },
      });
      expect(await getPublicTitleInterestCount(db, movie.id)).toBeNull();
      await db.gameMetadata.update({
        where: { titleId: upcoming.id },
        data: { releaseStatus: "RELEASED" },
      });
      expect(await getPublicTitleInterestCount(db, upcoming.id)).toBeNull();
    } finally {
      await db.user.deleteMany({ where: { id: { in: userIds } } });
      await db.title.deleteMany({
        where: { id: { in: [upcoming.id, movie.id] } },
      });
    }
  });

  it("preserves independent game tracking and ownership under retries and concurrent edits", async () => {
    const viewer = await account();
    const { id: titleId } = await game();
    const where = { userId: viewer.user.id, titleId };
    expect(await getTitleLibraryState(db, viewer, titleId)).toEqual({
      titleId,
      status: null,
      owned: false,
      canOwn: true,
      allowedStatuses: ["PLAYING", "COMPLETED", "WANT_TO_PLAY", "ABANDONED"],
    });
    expect(
      await setGameOwnership(db, viewer, { titleId, owned: true }),
    ).toMatchObject({ owned: true, status: null });
    expect(
      (await db.libraryEntry.findFirstOrThrow({ where })).statusSince,
    ).toBeNull();
    expect(await db.libraryEntry.count({ where })).toBe(1);
    await setGameOwnership(db, viewer, { titleId, owned: false });
    expect(await db.libraryEntry.count({ where })).toBe(0);

    await Promise.all([
      setLibraryStatus(db, viewer, { titleId, status: "WANT_TO_PLAY" }),
      setGameOwnership(db, viewer, { titleId, owned: true }),
    ]);
    const state = await db.libraryEntry.findFirstOrThrow({ where });
    expect(state).toMatchObject({ status: "WANT_TO_PLAY", owned: true });
    expect(state.statusSince).toBeInstanceOf(Date);
    await setGameOwnership(db, viewer, { titleId, owned: false });
    expect(
      (await db.libraryEntry.findFirstOrThrow({ where })).statusSince,
    ).toEqual(state.statusSince);
    await setGameOwnership(db, viewer, { titleId, owned: true });
    const beforeRetry = await db.libraryEntry.findFirstOrThrow({ where });
    expect(await db.libraryEntry.count({ where })).toBe(1);
    await setGameOwnership(db, viewer, { titleId, owned: true });
    expect(
      (await db.libraryEntry.findFirstOrThrow({ where })).updatedAt,
    ).toEqual(beforeRetry.updatedAt);

    for (const status of ["PLAYING", "COMPLETED", "ABANDONED"] as const) {
      expect(
        await setLibraryStatus(db, viewer, { titleId, status }),
      ).toMatchObject({ status, owned: true });
    }
    expect(
      await setGameOwnership(db, viewer, { titleId, owned: false }),
    ).toMatchObject({ status: "ABANDONED", owned: false });
    await setGameOwnership(db, viewer, { titleId, owned: true });
    expect(
      await setLibraryStatus(db, viewer, { titleId, status: null }),
    ).toMatchObject({ status: null, owned: true });
    expect(
      (await db.libraryEntry.findFirstOrThrow({ where })).statusSince,
    ).toBeNull();
    await setGameOwnership(db, viewer, { titleId, owned: false });
    expect(await db.libraryEntry.count({ where })).toBe(0);
    await expect(db.libraryEntry.create({ data: where })).rejects.toThrow();
  });

  it("enforces screen release state and content compatibility, including anime", async () => {
    const viewer = await account();
    const slug = randomUUID();
    const movie = await title({
      title: "Released movie",
      slug: `movie-${slug}`,
      type: "MOVIE",
      primaryReleaseDate: new Date("2000-01-01"),
      movie: { create: {} },
    });
    const anime = await title({
      title: "Upcoming anime",
      slug: `anime-${slug}`,
      type: "SERIES",
      isAnime: true,
      partialReleaseDate: { precision: "QUARTER", year: 2099, quarter: 2 },
      series: { create: {} },
    });
    const newShow = await title({
      title: "Unknown premiere",
      slug: `unknown-${slug}`,
      type: "SERIES",
      partialReleaseDate: {
        precision: "YEAR",
        year: new Date().getUTCFullYear(),
      },
      series: { create: {} },
    });
    const planned = await title({
      title: "Planned movie",
      slug: `planned-${slug}`,
      type: "MOVIE",
      movie: { create: { status: "PLANNED" } },
    });

    await expect(
      setLibraryStatus(db, viewer, {
        titleId: movie.id,
        status: "INTERESTED_IN",
      }),
    ).rejects.toMatchObject({ code: "INVALID_RELEASE_STATE" });
    await expect(
      setLibraryStatus(db, viewer, { titleId: movie.id, status: "PLAYING" }),
    ).rejects.toMatchObject({ code: "INCOMPATIBLE_STATUS" });
    await expect(
      setGameOwnership(db, viewer, { titleId: movie.id, owned: true }),
    ).rejects.toMatchObject({ code: "OWNERSHIP_GAME_ONLY" });
    await expect(
      setLibraryStatus(db, viewer, { titleId: anime.id, status: "WATCHED" }),
    ).rejects.toMatchObject({ code: "INVALID_RELEASE_STATE" });
    await expect(
      setLibraryStatus(db, viewer, { titleId: newShow.id, status: "WATCHED" }),
    ).rejects.toMatchObject({ code: "INVALID_RELEASE_STATE" });
    expect(await getTitleLibraryState(db, viewer, newShow.id)).toMatchObject({
      allowedStatuses: [],
    });
    expect(
      await setLibraryStatus(db, viewer, {
        titleId: movie.id,
        status: "WATCHED",
      }),
    ).toMatchObject({ status: "WATCHED", canOwn: false });
    expect(
      await setLibraryStatus(db, viewer, {
        titleId: anime.id,
        status: "INTERESTED_IN",
      }),
    ).toMatchObject({ status: "INTERESTED_IN" });
    expect(
      await setLibraryStatus(db, viewer, {
        titleId: planned.id,
        status: "INTERESTED_IN",
      }),
    ).toMatchObject({ status: "INTERESTED_IN" });
    await db.seriesMetadata.update({
      where: { titleId: anime.id },
      data: { status: "RETURNING" },
    });
    expect(await getTitleLibraryState(db, viewer, anime.id)).toMatchObject({
      status: "INTERESTED_IN",
      allowedStatuses: ["WATCHED"],
    });
    expect(
      await setLibraryStatus(db, viewer, {
        titleId: anime.id,
        status: "WATCHED",
      }),
    ).toMatchObject({ status: "WATCHED" });
  });

  it("scopes library filters, counts and pagination to the verified user and public titles", async () => {
    const viewer = await account();
    const other = await account();
    const slug = randomUUID();
    const tracked = await game({
      aliases: { create: { name: "Literal C6 %_ alias", normalizedKey: slug } },
    });
    const owned = await game();
    const hidden = await game();
    const deleted = await game();
    const movie = await title({
      title: "Watched movie",
      slug: `movie-${slug}`,
      type: "MOVIE",
      movie: { create: { status: "RELEASED" } },
    });
    for (const item of [tracked, hidden, deleted]) {
      await setLibraryStatus(db, viewer, {
        titleId: item.id,
        status: "PLAYING",
      });
    }
    await setGameOwnership(db, viewer, { titleId: owned.id, owned: true });
    await setLibraryStatus(db, viewer, {
      titleId: movie.id,
      status: "WATCHED",
    });
    await setGameOwnership(db, other, { titleId: tracked.id, owned: true });
    await db.title.update({
      where: { id: hidden.id },
      data: { publicationStatus: "ARCHIVED" },
    });
    await db.title.update({
      where: { id: deleted.id },
      data: { deletedAt: new Date() },
    });

    expect(await getTitleLibraryState(db, viewer, hidden.id)).toBeNull();
    expect(await getTitleLibraryState(db, viewer, randomUUID())).toBeNull();
    await expect(
      setGameOwnership(db, viewer, { titleId: deleted.id, owned: true }),
    ).rejects.toMatchObject({ code: "TITLE_NOT_AVAILABLE" });
    expect(await getTitleLibraryState(db, other, tracked.id)).toMatchObject({
      status: null,
      owned: true,
    });
    expect(await listUserLibrary(db, other)).toMatchObject({
      total: 1,
      items: [{ title: { id: tracked.id } }],
    });

    expect(
      await listUserLibrary(
        db,
        viewer,
        {
          query: "%_",
          kind: "GAME",
          status: "PLAYING",
          owned: false,
        },
        true,
      ),
    ).toMatchObject({
      total: 1,
      items: [
        {
          owned: false,
          status: "PLAYING",
          title: { id: tracked.id, kind: "GAME" },
        },
      ],
      counts: {
        total: 3,
        owned: 1,
        byStatus: { WATCHED: 1, PLAYING: 1 },
        byKind: { GAME: 2, MOVIE: 1, SERIES: 0 },
      },
    });
    expect(
      await listUserLibrary(db, viewer, { status: null, owned: true }),
    ).toMatchObject({ total: 1, items: [{ title: { id: owned.id } }] });
    expect(
      await listUserLibrary(db, viewer, { page: 3, pageSize: 1 }),
    ).toMatchObject({ total: 3, page: 3, pageSize: 1 });
    expect(
      await listUserLibrary(db, viewer, { page: 4, pageSize: 1 }),
    ).toMatchObject({ total: 3, items: [] });
  });

  it("rejects unauthenticated, unverified and suspended accounts", async () => {
    const { id: titleId } = await game();
    const unverified = await account(null);
    const suspended = await account();
    await expect(getTitleLibraryState(db, null, titleId)).rejects.toThrow(
      "Authentication is required",
    );
    expect(() =>
      setLibraryStatus(db, unverified, { titleId, status: "PLAYING" }),
    ).toThrow("Email verification is required");
    await db.user.update({
      where: { id: suspended.user.id },
      data: { status: "SUSPENDED" },
    });
    await expect(
      setGameOwnership(db, suspended, { titleId, owned: true }),
    ).rejects.toThrow("This account is unavailable");
    await expect(
      listUserLibrary(db, {
        ...suspended,
        user: { ...suspended.user, status: "SUSPENDED" },
      }),
    ).rejects.toThrow("This account is unavailable");
    expect(await db.libraryEntry.count({ where: { titleId } })).toBe(0);
  });
});
