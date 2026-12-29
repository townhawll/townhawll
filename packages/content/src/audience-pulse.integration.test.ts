import { randomUUID } from "node:crypto";
import { CommunityRestrictedError } from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import type { Prisma } from "@townhawll/db/runtime-client";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  getAudiencePulse,
  getViewerTitleRating,
  removeTitleRating,
  setTitleRating,
  type SetTitleRatingInput,
} from "./audience-pulse.ts";
import { setGameOwnership, setLibraryStatus } from "./user-library.ts";

vi.mock("@townhawll/cache", () => ({ takeRateLimit: vi.fn() }));

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  ) {
    throw new Error("Use a disposable local PostgreSQL test database.");
  }
}

let db: typeof import("@townhawll/db").db;

async function viewer(
  overrides: Pick<Prisma.UserCreateInput, "status" | "emailVerified"> = {},
) {
  const user = await db.user.create({
    data: {
      email: `pulse-${randomUUID()}@example.test`,
      emailVerified: new Date(),
      ...overrides,
    },
    select: { id: true, emailVerified: true, status: true },
  });
  return {
    user: { ...user, username: null },
    expires: "2099-01-01T00:00:00.000Z",
  };
}

async function title(overrides: Partial<Prisma.TitleCreateInput> = {}) {
  return db.title.create({
    data: {
      title: "Audience Pulse fixture",
      slug: `pulse-${randomUUID()}`,
      type: "GAME",
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
      primaryReleaseDate: new Date("2000-01-01"),
      ...(overrides.type === undefined && { game: { create: {} } }),
      ...overrides,
    },
    select: { id: true },
  });
}

describe.skipIf(!enabled)("Audience Pulse PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });

  beforeEach(() => {
    vi.mocked(takeRateLimit).mockReset().mockResolvedValue({
      allowed: true,
      remaining: 29,
      retryAfterSeconds: 60,
    });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it("creates one vote under concurrent submissions, changes it and removes it", async () => {
    const actor = await viewer();
    const { id: titleId } = await title();
    const data = { titleId, category: "HOOKED" } as const;
    const submitted = await Promise.all(
      Array.from({ length: 4 }, () => setTitleRating(db, actor, data)),
    );
    for (const pulse of submitted) {
      expect(pulse).toMatchObject({
        totalVotes: 1,
        viewerRating: "HOOKED",
        dominant: { category: "HOOKED", votes: 1, percentage: 100 },
        tiedCategories: [],
      });
    }
    const row = await db.rating.findFirstOrThrow({ where: { titleId } });
    await expect(
      db.rating.create({ data: { ...data, userId: actor.user.id } }),
    ).rejects.toMatchObject({ code: "P2002" });
    expect(await setTitleRating(db, actor, data)).toMatchObject({
      totalVotes: 1,
    });
    expect(await db.rating.findFirstOrThrow({ where: { titleId } })).toEqual(
      row,
    );

    const changed = await setTitleRating(db, actor, {
      titleId,
      category: "ON_EDGE",
    });
    expect(changed.totalVotes).toBe(1);
    expect(changed.categories.map(({ votes }) => votes)).toEqual([0, 0, 1, 0]);
    expect(await getViewerTitleRating(db, actor, titleId)).toEqual({
      titleId,
      category: "ON_EDGE",
    });
    const removed = await removeTitleRating(db, actor, titleId);
    expect(removed).toMatchObject({
      totalVotes: 0,
      dominant: null,
      viewerRating: null,
      tiedCategories: [],
    });
    expect(
      removed.categories.map(({ votes, percentage }) => [votes, percentage]),
    ).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    expect(await removeTitleRating(db, actor, titleId)).toEqual(removed);
  });

  it("keeps votes independent and calculates exact counts, rounded shares and ties", async () => {
    const { id: titleId } = await title();
    const [first, second, third] = await Promise.all([
      viewer(),
      viewer(),
      viewer(),
    ]);
    const empty = await getAudiencePulse(db, titleId);
    expect(
      empty?.categories.map(({ category, votes, percentage }) => [
        category,
        votes,
        percentage,
      ]),
    ).toEqual([
      ["TOP_OF_THE_LINE", 0, 0],
      ["HOOKED", 0, 0],
      ["ON_EDGE", 0, 0],
      ["TRAIN_WRECK", 0, 0],
    ]);
    await setTitleRating(db, first, { titleId, category: "TOP_OF_THE_LINE" });
    await setTitleRating(db, second, { titleId, category: "HOOKED" });
    await setTitleRating(db, third, { titleId, category: "HOOKED" });
    expect(await getAudiencePulse(db, titleId)).toMatchObject({
      totalVotes: 3,
      dominant: { category: "HOOKED", votes: 2, percentage: 66.67 },
      viewerRating: null,
    });
    expect(
      (await getAudiencePulse(db, titleId, first))?.categories[0],
    ).toMatchObject({ votes: 1, percentage: 33.33 });
    expect((await getAudiencePulse(db, titleId, first))?.viewerRating).toBe(
      "TOP_OF_THE_LINE",
    );
    expect((await getAudiencePulse(db, titleId, third))?.viewerRating).toBe(
      "HOOKED",
    );

    const tied = await setTitleRating(db, third, {
      titleId,
      category: "TRAIN_WRECK",
    });
    expect(tied.dominant).toBeNull();
    expect(
      tied.tiedCategories.map(({ category, votes, percentage }) => [
        category,
        votes,
        percentage,
      ]),
    ).toEqual([
      ["TOP_OF_THE_LINE", 1, 33.33],
      ["HOOKED", 1, 33.33],
      ["TRAIN_WRECK", 1, 33.33],
    ]);
  });

  it("requires eligible verified sessions and rejects invalid or impersonated input", async () => {
    const { id: titleId } = await title();
    const data = { titleId, category: "ON_EDGE" } as const;
    const unverified = await viewer({ emailVerified: null });
    const actor = await viewer();
    const suspended = await viewer({ status: "SUSPENDED" });
    expect(() => setTitleRating(db, null, data)).toThrow(
      "Authentication is required.",
    );
    expect(() => removeTitleRating(db, null, titleId)).toThrow(
      "Authentication is required.",
    );
    expect(() => setTitleRating(db, unverified, data)).toThrow(
      "Email verification is required.",
    );
    expect(() => setTitleRating(db, suspended, data)).toThrow(
      "This account is unavailable.",
    );
    expect(() =>
      setTitleRating(db, actor, {
        ...data,
        category: "STARS" as SetTitleRatingInput["category"],
      }),
    ).toThrow();
    expect(() =>
      setTitleRating(db, actor, { ...data, titleId: "invalid/id" }),
    ).toThrow();
    const impersonation = { ...data, userId: suspended.user.id };
    expect(() => setTitleRating(db, actor, impersonation)).toThrow();
    expect(takeRateLimit).not.toHaveBeenCalled();

    await setTitleRating(db, actor, data);
    await db.user.update({
      where: { id: actor.user.id },
      data: { status: "RESTRICTED" },
    });
    await expect(setTitleRating(db, actor, data)).rejects.toThrow(
      CommunityRestrictedError,
    );
    expect(await removeTitleRating(db, actor, titleId)).toMatchObject({
      totalVotes: 0,
    });
  });

  it("rate limits both mutation paths using the authenticated user's identity", async () => {
    const actor = await viewer();
    const { id: titleId } = await title();
    vi.mocked(takeRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 18,
    });
    await expect(
      setTitleRating(db, actor, { titleId, category: "HOOKED" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 18 });
    await expect(removeTitleRating(db, actor, titleId)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
    expect(takeRateLimit).toHaveBeenCalledTimes(2);
    expect(takeRateLimit).toHaveBeenCalledWith({
      namespace: "audience-pulse:mutation",
      signal: actor.user.id,
      limit: 30,
      windowSeconds: 60,
    });
    expect(await db.rating.count({ where: { titleId } })).toBe(0);
  });

  it("honors public visibility and hides votes after a title becomes non-public", async () => {
    const actor = await viewer();
    const { id: archivedId } = await title();
    await setTitleRating(db, actor, {
      titleId: archivedId,
      category: "HOOKED",
    });
    await db.title.update({
      where: { id: archivedId },
      data: { publicationStatus: "ARCHIVED" },
    });
    const draft = await title({ publicationStatus: "DRAFT" });
    const deleted = await title({ deletedAt: new Date() });
    const unapproved = await title({ reviewStatus: "NEEDS_REVIEW" });
    for (const titleId of [
      archivedId,
      draft.id,
      deleted.id,
      unapproved.id,
      randomUUID(),
    ]) {
      expect(await getAudiencePulse(db, titleId, actor)).toBeNull();
      expect(await getViewerTitleRating(db, actor, titleId)).toBeNull();
      await expect(
        setTitleRating(db, actor, { titleId, category: "HOOKED" }),
      ).rejects.toMatchObject({ code: "TITLE_NOT_AVAILABLE" });
      await expect(removeTitleRating(db, actor, titleId)).rejects.toMatchObject(
        { code: "TITLE_NOT_AVAILABLE" },
      );
    }
    expect(await db.rating.count({ where: { titleId: archivedId } })).toBe(1);
  });

  it.each([
    ["games", { type: "GAME", game: { create: {} } }],
    ["movies", { type: "MOVIE", movie: { create: {} } }],
    ["shows", { type: "SERIES", series: { create: {} } }],
    ["anime", { type: "SERIES", isAnime: true, series: { create: {} } }],
  ] as const)(
    "accepts votes for %s before they are in the library",
    async (_kind, fixture) => {
      const actor = await viewer();
      const { id: titleId } = await title(fixture);
      expect(
        await setTitleRating(db, actor, { titleId, category: "TRAIN_WRECK" }),
      ).toMatchObject({ totalVotes: 1, viewerRating: "TRAIN_WRECK" });
      expect(
        await db.libraryEntry.findUnique({
          where: { userId_titleId: { userId: actor.user.id, titleId } },
        }),
      ).toMatchObject({
        status: fixture.type === "GAME" ? "PLAYING" : "WATCHED",
        owned: fixture.type === "GAME",
      });
    },
  );

  it("marks a tracked game as owned without changing its status or progress", async () => {
    const actor = await viewer();
    const { id: titleId } = await title();
    const where = { userId_titleId: { userId: actor.user.id, titleId } };
    await setLibraryStatus(db, actor, { titleId, status: "COMPLETED" });
    const { statusSince, createdAt } = await db.libraryEntry.findUniqueOrThrow({
      where,
    });

    await setTitleRating(db, actor, { titleId, category: "HOOKED" });
    expect(await db.libraryEntry.findUniqueOrThrow({ where })).toMatchObject({
      status: "COMPLETED",
      owned: true,
      statusSince,
      createdAt,
    });

    await setGameOwnership(db, actor, { titleId, owned: false });
    await setTitleRating(db, actor, { titleId, category: "ON_EDGE" });
    expect(await db.libraryEntry.findUniqueOrThrow({ where })).toMatchObject({
      owned: false,
      status: "COMPLETED",
      statusSince,
    });
  });
});
