import { randomUUID } from "node:crypto";
import { CommunityRestrictedError } from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { setSeasonWatched } from "./season-engagement.ts";
import {
  getAudiencePulse,
  removeTitleRating,
  setTitleRating,
} from "./audience-pulse.ts";
import { getProfileActivity } from "./profile-activity.ts";
import * as library from "./user-library.ts";
import {
  getTitleLibraryState,
  listUserLibrary,
  setGameOwnership,
  setLibraryStatus,
} from "./user-library.ts";
import {
  createTitleReview,
  deleteTitleReview,
  editTitleReview,
  getReviewHelpfulState,
  getTitleReviews,
  getViewerTitleReview,
  revealTitleReview,
  setReviewHelpfulVote,
} from "./title-reviews.ts";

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

async function viewer({ verified = true, onboarded = true } = {}) {
  const username = "review_" + randomUUID().slice(0, 8);
  const user = await db.user.create({
    data: {
      email: `${username}@example.test`,
      emailVerified: verified ? new Date() : null,
      profile: {
        create: {
          username,
          displayName: "Reviewer",
          onboardingCompletedAt: onboarded ? new Date() : null,
        },
      },
    },
    select: { id: true, emailVerified: true, status: true },
  });
  return { user: { ...user, username }, expires: "2099-01-01T00:00:00.000Z" };
}

async function title(
  type: "GAME" | "MOVIE" | "SERIES" = "GAME",
  isAnime = false,
) {
  return db.title.create({
    data: {
      title: "Review fixture",
      primaryReleaseDate: new Date("2000-01-01"),
      slug: "review-" + randomUUID(),
      type,
      isAnime,
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
      ...(type === "GAME"
        ? { game: { create: {} } }
        : type === "MOVIE"
          ? { movie: { create: {} } }
          : { series: { create: {} } }),
    },
    select: { id: true },
  });
}

describe.skipIf(!enabled)("title reviews PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  beforeEach(() => {
    vi.mocked(takeRateLimit).mockReset().mockResolvedValue({
      allowed: true,
      remaining: 19,
      retryAfterSeconds: 60,
    });
  });
  afterAll(async () => db?.$disconnect());

  it("rejects rating and review writes for an upcoming title at the server boundary", async () => {
    const actor = await viewer();
    const { id: titleId } = await title("SERIES", true);
    await db.title.update({
      where: { id: titleId },
      data: { primaryReleaseDate: new Date("2099-06-01") },
    });
    await expect(
      setTitleRating(db, actor, { titleId, category: "HOOKED" }),
    ).rejects.toMatchObject({ code: "TITLE_NOT_RELEASED" });
    await expect(
      createTitleReview(db, actor, {
        titleId,
        text: "Too early",
        spoiler: false,
      }),
    ).rejects.toThrow("Reviews open when this title is released.");
    expect(await db.libraryEntry.count({ where: { titleId } })).toBe(0);
  });

  it("keeps season engagement independent and rejects a future or mismatched season", async () => {
    const actor = await viewer();
    const { id: titleId } = await title("SERIES", true);
    const { id: otherId } = await title("SERIES");
    const createSeason = (seasonNumber: number, airDate = "2001-01-01") =>
      db.season.create({
        data: {
          seriesTitleId: titleId,
          seasonNumber,
          airDate: new Date(airDate),
        },
      });
    const one = await createSeason(1);
    const two = await createSeason(2);
    const upcoming = await createSeason(3, "2099-01-01");
    await setTitleRating(db, actor, { titleId, category: "ON_EDGE" });
    await setTitleRating(db, actor, {
      titleId,
      seasonId: one.id,
      category: "HOOKED",
    });
    await createTitleReview(db, actor, {
      titleId,
      text: "Series review",
      spoiler: false,
    });
    await createTitleReview(db, actor, {
      titleId,
      seasonId: one.id,
      text: "Season review",
      spoiler: true,
    });
    expect(await getTitleReviews(db, titleId)).toMatchObject({
      total: 1,
      items: [{ text: "Series review" }],
    });
    expect(await getTitleReviews(db, titleId, null, {}, one.id)).toMatchObject({
      total: 1,
      items: [{ text: null, rating: { category: "HOOKED" } }],
    });
    expect(await getTitleReviews(db, titleId, null, {}, two.id)).toMatchObject({
      total: 0,
    });
    expect(await getAudiencePulse(db, titleId, actor)).toMatchObject({
      viewerRating: "ON_EDGE",
    });
    expect(await getAudiencePulse(db, titleId, actor, two.id)).toMatchObject({
      totalVotes: 0,
    });
    await expect(
      setTitleRating(db, actor, {
        titleId: otherId,
        seasonId: one.id,
        category: "HOOKED",
      }),
    ).rejects.toMatchObject({ code: "TITLE_NOT_AVAILABLE" });
    await expect(
      createTitleReview(db, actor, {
        titleId,
        seasonId: upcoming.id,
        text: "Too early",
        spoiler: false,
      }),
    ).rejects.toThrow("Reviews open");
    const watch = { titleId, seasonId: one.id, watched: true };
    expect(await setSeasonWatched(db, actor, watch)).toBe(true);
    expect(await setSeasonWatched(db, actor, watch)).toBe(true);
    expect(
      await db.seasonWatch.count({
        where: { userId: actor.user.id, seasonId: { in: [one.id, two.id] } },
      }),
    ).toBe(1);
    expect(
      await db.libraryEntry.count({
        where: { userId: actor.user.id, titleId },
      }),
    ).toBe(1);
    expect(
      await setSeasonWatched(db, actor, { ...watch, watched: false }),
    ).toBe(true);
    expect(
      await db.seasonWatch.count({
        where: { userId: actor.user.id, seasonId: one.id },
      }),
    ).toBe(0);
  });

  it.each([
    ["GAME", "PLAYING", false],
    ["MOVIE", "WATCHED", false],
    ["SERIES", "WATCHED", false],
    ["SERIES", "WATCHED", true],
  ] as const)(
    "tracks %s titles as %s (anime: %s)",
    async (type, status, isAnime) => {
      const [rater, reviewer, { id: titleId }] = await Promise.all([
        viewer(),
        viewer(),
        title(type, isAnime),
      ]);
      await setTitleRating(db, rater, { titleId, category: "TRAIN_WRECK" });
      await createTitleReview(db, reviewer, {
        titleId,
        text: "A review without a rating.",
        spoiler: false,
      });
      const entries = await db.libraryEntry.findMany({ where: { titleId } });
      expect(entries).toHaveLength(2);
      for (const { user } of [rater, reviewer]) {
        const entry = entries.find(({ userId }) => userId === user.id);
        expect(entry).toMatchObject({
          status,
          owned: type === "GAME" && user.id === rater.user.id,
        });
        expect(entry?.statusSince).toBeInstanceOf(Date);
      }
      expect(await getTitleLibraryState(db, rater, titleId)).toMatchObject({
        status,
      });
      expect(await listUserLibrary(db, reviewer)).toMatchObject({ total: 1 });
      expect(
        await getProfileActivity(db, reviewer.user.id, reviewer, {}),
      ).toMatchObject({
        access: "visible",
        data: { stats: { tracked: 1 } },
      });
    },
  );

  it("tracks only the contributing season and preserves explicit unwatched edits", async () => {
    const actor = await viewer();
    const { id: titleId } = await title("SERIES");
    const createSeason = (seasonNumber: number, airDate = "2001-01-01") =>
      db.season.create({
        data: {
          seriesTitleId: titleId,
          seasonNumber,
          airDate: new Date(airDate),
        },
      });
    const rated = await createSeason(1);
    const reviewed = await createSeason(2);
    await createSeason(3);
    const upcoming = await createSeason(4, "2099-01-01");
    const userId = actor.user.id;
    const rating = { titleId, seasonId: rated.id, category: "HOOKED" } as const;
    const review = {
      titleId,
      seasonId: reviewed.id,
      text: "Season only.",
      spoiler: false,
    };
    await setTitleRating(db, actor, rating);
    await createTitleReview(db, actor, review);
    await expect(
      setTitleRating(db, actor, { ...rating, seasonId: upcoming.id }),
    ).rejects.toMatchObject({ code: "TITLE_NOT_RELEASED" });
    expect(
      (await db.seasonWatch.findMany({ where: { userId } }))
        .map(({ seasonId }) => seasonId)
        .sort(),
    ).toEqual([rated.id, reviewed.id].sort());
    expect(await db.libraryEntry.count({ where: { userId, titleId } })).toBe(0);

    await setSeasonWatched(db, actor, {
      titleId,
      seasonId: rated.id,
      watched: false,
    });
    await setTitleRating(db, actor, { ...rating, category: "ON_EDGE" });
    await deleteTitleReview(db, actor, titleId, reviewed.id);
    expect(await db.seasonWatch.findMany({ where: { userId } })).toEqual([
      expect.objectContaining({ seasonId: reviewed.id }),
    ]);
  });

  it("does not overwrite manually saved status, ownership, or tracking timestamps", async () => {
    const actor = await viewer();
    const { id: titleId } = await title();
    const where = { userId_titleId: { userId: actor.user.id, titleId } };
    await setGameOwnership(db, actor, { titleId, owned: true });
    const ownedOnly = await db.libraryEntry.findUniqueOrThrow({ where });
    await setTitleRating(db, actor, { titleId, category: "HOOKED" });
    expect(await db.libraryEntry.findUniqueOrThrow({ where })).toEqual(
      ownedOnly,
    );

    await setLibraryStatus(db, actor, { titleId, status: "COMPLETED" });
    const completed = await db.libraryEntry.findUniqueOrThrow({ where });
    await createTitleReview(db, actor, {
      titleId,
      text: "Finished.",
      spoiler: false,
    });
    expect(await db.libraryEntry.findUniqueOrThrow({ where })).toEqual(
      completed,
    );
  });

  it("serializes concurrent contributions and manual library writes", async () => {
    const actor = await viewer();
    const { id: titleId } = await title();
    const userId = actor.user.id;
    await Promise.all([
      setTitleRating(db, actor, { titleId, category: "HOOKED" }),
      createTitleReview(db, actor, {
        titleId,
        text: "One entry.",
        spoiler: false,
      }),
      setLibraryStatus(db, actor, { titleId, status: "WANT_TO_PLAY" }),
      setGameOwnership(db, actor, { titleId, owned: true }),
    ]);
    expect(
      await db.libraryEntry.findMany({ where: { userId, titleId } }),
    ).toEqual([
      expect.objectContaining({ status: "WANT_TO_PLAY", owned: true }),
    ]);
  });

  it("leaves library entries in place on contribution edits and removals", async () => {
    const actor = await viewer();
    const { id: titleId } = await title("MOVIE");
    const where = { userId_titleId: { userId: actor.user.id, titleId } };
    const review = { titleId, text: "Original.", spoiler: false };
    await setTitleRating(db, actor, { titleId, category: "HOOKED" });
    await createTitleReview(db, actor, review);
    const entry = await db.libraryEntry.findUniqueOrThrow({ where });
    await setTitleRating(db, actor, { titleId, category: "ON_EDGE" });
    await editTitleReview(db, actor, { ...review, text: "Edited." });
    await removeTitleRating(db, actor, titleId);
    await deleteTitleReview(db, actor, titleId);
    expect(await db.libraryEntry.findUniqueOrThrow({ where })).toEqual(entry);
  });

  it("does not recreate manually removed entries on edits or rejected submissions", async () => {
    const actor = await viewer();
    const { id: titleId } = await title("MOVIE");
    const review = { titleId, text: "Existing.", spoiler: false };
    await setTitleRating(db, actor, { titleId, category: "HOOKED" });
    await createTitleReview(db, actor, review);
    await setLibraryStatus(db, actor, { titleId, status: null });
    await expect(createTitleReview(db, actor, review)).rejects.toThrow(
      "already reviewed",
    );
    await setTitleRating(db, actor, { titleId, category: "ON_EDGE" });
    await editTitleReview(db, actor, { ...review, text: "Edited." });
    expect(await db.libraryEntry.count({ where: { titleId } })).toBe(0);
  });

  it("rolls back a contribution and auto-tracking together on a late failure", async () => {
    const actor = await viewer();
    const { id: titleId } = await title();
    const track = library.trackLibraryFromEngagement;
    const failAfterInsert: typeof track = async (...args) => {
      await track(...args);
      throw new Error("Injected failure after tracking");
    };
    const tracking = vi
      .spyOn(library, "trackLibraryFromEngagement")
      .mockImplementationOnce(failAfterInsert)
      .mockImplementationOnce(failAfterInsert);
    try {
      await expect(
        setTitleRating(db, actor, { titleId, category: "HOOKED" }),
      ).rejects.toThrow("Injected failure after tracking");
      await expect(
        createTitleReview(db, actor, {
          titleId,
          text: "Rollback.",
          spoiler: false,
        }),
      ).rejects.toThrow("Injected failure after tracking");
      expect(await db.libraryEntry.count({ where: { titleId } })).toBe(0);
      expect(await db.rating.count({ where: { titleId } })).toBe(0);
      expect(await db.review.count({ where: { titleId } })).toBe(0);
    } finally {
      tracking.mockRestore();
    }
  });

  it("creates a trimmed review, edits in place, and deletes without requiring a rating", async () => {
    const actor = await viewer();
    const { id: titleId } = await title();
    await createTitleReview(db, actor, {
      titleId,
      text: "  Thoughtful pacing.  ",
      spoiler: false,
    });
    const review = await getViewerTitleReview(db, actor, titleId);
    expect(review).toMatchObject({
      text: "Thoughtful pacing.",
      spoiler: false,
    });
    expect(await getTitleReviews(db, titleId)).toMatchObject({
      total: 1,
      items: [
        {
          text: "Thoughtful pacing.",
          rating: null,
          edited: false,
          author: { username: actor.user.username, avatarUrl: null },
        },
      ],
    });
    await editTitleReview(db, actor, {
      titleId,
      text: "More thoughts.",
      spoiler: true,
    });
    expect(await getViewerTitleReview(db, actor, titleId)).toMatchObject({
      id: review?.id,
      text: "More thoughts.",
      spoiler: true,
    });
    expect(
      await getTitleReviews(db, titleId, null, { showSpoilers: true }),
    ).toMatchObject({
      items: [{ edited: true, text: "More thoughts." }],
    });
    await deleteTitleReview(db, actor, titleId);
    expect(await getViewerTitleReview(db, actor, titleId)).toBeNull();
    expect(await getTitleReviews(db, titleId)).toMatchObject({
      total: 0,
      items: [],
    });
  });

  it("allows at most one review under concurrent submissions and enforces database uniqueness", async () => {
    const actor = await viewer();
    const { id: titleId } = await title();
    const input = { titleId, text: "One review.", spoiler: false };
    const results = await Promise.allSettled([
      createTitleReview(db, actor, input),
      createTitleReview(db, actor, input),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    await expect(
      db.review.create({ data: { ...input, userId: actor.user.id } }),
    ).rejects.toMatchObject({ code: "P2002" });
    expect(await db.review.count({ where: { titleId } })).toBe(1);
  });

  it("enforces ownership, account eligibility, visibility, and input bounds", async () => {
    const [owner, other, unverified, unfinished] = await Promise.all([
      viewer(),
      viewer(),
      viewer({ verified: false }),
      viewer({ onboarded: false }),
    ]);
    const { id: titleId } = await title("MOVIE");
    const input = { titleId, text: "Author's review.", spoiler: false };
    expect(() => createTitleReview(db, null, input)).toThrow("Authentication");
    expect(() => createTitleReview(db, unverified, input)).toThrow(
      "verification",
    );
    for (const text of [" \n ", "x".repeat(1001)])
      expect(() => createTitleReview(db, owner, { ...input, text })).toThrow();
    await expect(createTitleReview(db, unfinished, input)).rejects.toThrow(
      "setting up your profile",
    );
    await createTitleReview(db, owner, input);
    await expect(editTitleReview(db, other, input)).rejects.toThrow(
      "unavailable",
    );
    await deleteTitleReview(db, other, titleId);
    expect(await getViewerTitleReview(db, owner, titleId)).toMatchObject({
      text: input.text,
    });

    await db.user.update({
      where: { id: owner.user.id },
      data: { status: "RESTRICTED" },
    });
    await expect(editTitleReview(db, owner, input)).rejects.toThrow(
      CommunityRestrictedError,
    );
    await deleteTitleReview(db, owner, titleId);
    expect(await db.review.count({ where: { titleId } })).toBe(0);
    await db.title.update({
      where: { id: titleId },
      data: { publicationStatus: "ARCHIVED" },
    });
    await expect(createTitleReview(db, other, input)).rejects.toThrow(
      "title is unavailable",
    );
    expect(await getTitleReviews(db, titleId)).toBeNull();
  });

  it("returns a bounded spoiler preview and hides reviews from ineligible public authors", async () => {
    const actor = await viewer();
    const { id: titleId } = await title("SERIES", true);
    const preview = "Review text intended for the blurred preview. "
      .repeat(5)
      .slice(0, 180);
    const remainder = "The final clue is hidden until reveal.";
    const text = preview + remainder;
    await createTitleReview(db, actor, { titleId, text, spoiler: true });
    const hidden = await getTitleReviews(db, titleId);
    expect(hidden).toMatchObject({
      items: [{ spoilerPreview: preview, text: null }],
    });
    expect(JSON.stringify(hidden)).not.toContain(remainder);
    const id = hidden!.items[0]!.id;
    expect(await revealTitleReview(db, titleId, id)).toBe(text);
    expect(
      await getTitleReviews(db, titleId, null, { showSpoilers: true }),
    ).toMatchObject({ items: [{ text }] });
    expect(await getTitleReviews(db, titleId, actor)).toMatchObject({
      items: [{ text: null }],
      ownReview: { text },
    });
    await db.user.update({
      where: { id: actor.user.id },
      data: { status: "SUSPENDED" },
    });
    expect(await getTitleReviews(db, titleId)).toMatchObject({
      total: 0,
      items: [],
    });
    await expect(revealTitleReview(db, titleId, id)).rejects.toThrow(
      "unavailable",
    );
  });

  it("reads the current rating without copying it, while create and delete remain independent", async () => {
    const actor = await viewer();
    const { id: titleId } = await title("SERIES");
    await setTitleRating(db, actor, { titleId, category: "HOOKED" });
    expect(await getViewerTitleReview(db, actor, titleId)).toBeNull();
    await createTitleReview(db, actor, {
      titleId,
      text: "Review and rating are separate.",
      spoiler: false,
    });
    expect(await getTitleReviews(db, titleId)).toMatchObject({
      items: [{ rating: { category: "HOOKED" } }],
    });
    await setTitleRating(db, actor, { titleId, category: "ON_EDGE" });
    expect(await getTitleReviews(db, titleId, actor)).toMatchObject({
      viewer: { rating: { category: "ON_EDGE" } },
      items: [{ rating: { category: "ON_EDGE" } }],
    });
    await removeTitleRating(db, actor, titleId);
    expect(await getTitleReviews(db, titleId)).toMatchObject({
      total: 1,
      items: [{ rating: null }],
    });
    await setTitleRating(db, actor, { titleId, category: "TOP_OF_THE_LINE" });
    await deleteTitleReview(db, actor, titleId);
    expect(await db.rating.count({ where: { titleId } })).toBe(1);
  });

  it("paginates visible reviews with stable newest and oldest sorting", async () => {
    const { id: titleId } = await title();
    const actors = await Promise.all(
      Array.from({ length: 11 }, () => viewer()),
    );
    await db.review.createMany({
      data: actors.map((actor, index) => ({
        userId: actor.user.id,
        titleId,
        text: `Review ${index}`,
        createdAt: new Date(index * 1000),
      })),
    });
    const newest = await getTitleReviews(db, titleId);
    expect(newest).toMatchObject({
      total: 11,
      page: 1,
      pageCount: 2,
    });
    expect(newest?.items).toHaveLength(10);
    expect(newest?.items[0]).toMatchObject({ text: "Review 10" });
    expect(
      await getTitleReviews(db, titleId, null, { sort: "oldest", page: 2 }),
    ).toMatchObject({
      total: 11,
      page: 2,
      items: [{ text: "Review 10" }],
    });
  });

  it("rejects rate-limited mutations before writing", async () => {
    const actor = await viewer();
    const { id: titleId } = await title();
    vi.mocked(takeRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 12,
    });
    await expect(
      createTitleReview(db, actor, {
        titleId,
        text: "Rate-limited",
        spoiler: false,
      }),
    ).rejects.toThrow("Too many review changes");
    expect(takeRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ signal: actor.user.id }),
    );
    expect(await db.review.count({ where: { titleId } })).toBe(0);
  });
  it("counts distinct concurrent helpful votes and keeps ratings independent", async () => {
    const [author, first, second] = await Promise.all([
      viewer(),
      viewer(),
      viewer(),
    ]);
    const { id: titleId } = await title();
    await createTitleReview(db, author, {
      titleId,
      text: "Helpful review",
      spoiler: false,
    });
    const { id: reviewId } = (await getViewerTitleReview(db, author, titleId))!;
    const vote = (actor: typeof first, enabled: boolean) =>
      setReviewHelpfulVote(db, actor, { reviewId, enabled });

    expect(await getReviewHelpfulState(db, reviewId)).toEqual({
      helpfulCount: 0,
      viewerHasVoted: false,
    });
    await Promise.all([
      vote(first, true),
      vote(first, true),
      vote(second, true),
    ]);
    expect(await db.reviewHelpfulVote.count({ where: { reviewId } })).toBe(2);
    expect(await getReviewHelpfulState(db, reviewId, first)).toEqual({
      helpfulCount: 2,
      viewerHasVoted: true,
    });
    expect(await getTitleReviews(db, titleId, author)).toMatchObject({
      items: [
        {
          id: reviewId,
          isOwn: true,
          helpfulCount: 2,
          viewerHasVoted: false,
          rating: null,
        },
      ],
    });
    expect(
      await getProfileActivity(db, author.user.id, second, { tab: "reviews" }),
    ).toMatchObject({
      access: "visible",
      data: {
        items: [{ id: reviewId, helpfulCount: 2, viewerHasVoted: true }],
      },
    });
    expect(await db.rating.count({ where: { titleId } })).toBe(0);

    await Promise.all([vote(first, false), vote(first, false)]);
    await db.user.update({
      where: { id: second.user.id },
      data: { status: "RESTRICTED" },
    });
    await expect(vote(second, true)).rejects.toThrow(CommunityRestrictedError);
    expect(await vote(second, false)).toEqual({
      helpfulCount: 0,
      viewerHasVoted: false,
    });
    expect(await getReviewHelpfulState(db, reviewId, first)).toEqual({
      helpfulCount: 0,
      viewerHasVoted: false,
    });
  });

  it("enforces vote authorization, rate limits and review visibility", async () => {
    const [author, voter, unverified] = await Promise.all([
      viewer(),
      viewer(),
      viewer({ verified: false }),
    ]);
    const { id: titleId } = await title();
    await createTitleReview(db, author, {
      titleId,
      text: "Restricted targets",
      spoiler: false,
    });
    const { id: reviewId } = (await getViewerTitleReview(db, author, titleId))!;
    const input = { reviewId, enabled: true };
    await expect(setReviewHelpfulVote(db, null, input)).rejects.toMatchObject({
      name: "AuthenticationRequiredError",
    });
    await expect(
      setReviewHelpfulVote(db, unverified, input),
    ).rejects.toMatchObject({ name: "EmailVerificationRequiredError" });
    await expect(setReviewHelpfulVote(db, author, input)).rejects.toThrow(
      "own review",
    );

    vi.mocked(takeRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 20,
    });
    await expect(setReviewHelpfulVote(db, voter, input)).rejects.toThrow(
      "Too many vote changes",
    );
    expect(await db.reviewHelpfulVote.count({ where: { reviewId } })).toBe(0);

    await db.user.update({
      where: { id: voter.user.id },
      data: { status: "BANNED" },
    });
    await expect(setReviewHelpfulVote(db, voter, input)).rejects.toMatchObject({
      name: "AccountUnavailableError",
    });
    await db.user.update({
      where: { id: voter.user.id },
      data: { status: "ACTIVE" },
    });
    await db.user.update({
      where: { id: author.user.id },
      data: { status: "SUSPENDED" },
    });
    expect(await getReviewHelpfulState(db, reviewId)).toBeNull();
    await expect(setReviewHelpfulVote(db, voter, input)).rejects.toThrow(
      "review is unavailable",
    );
    await db.user.update({
      where: { id: author.user.id },
      data: { status: "ACTIVE" },
    });
    await db.profile.update({
      where: { userId: author.user.id },
      data: { activityPublic: false },
    });
    expect(
      await getProfileActivity(db, author.user.id, voter, { tab: "reviews" }),
    ).toEqual({
      access: "private",
      follow: { counts: null, viewerFollowing: false },
    });
    // Written reviews still appear on the title page under the existing activity privacy policy.
    await setReviewHelpfulVote(db, voter, input);
    await db.title.update({
      where: { id: titleId },
      data: { deletedAt: new Date() },
    });
    expect(await getReviewHelpfulState(db, reviewId, voter)).toBeNull();
    await expect(
      setReviewHelpfulVote(db, voter, { ...input, enabled: false }),
    ).rejects.toThrow("review is unavailable");
    await db.review.delete({ where: { id: reviewId } });
    expect(await db.reviewHelpfulVote.count({ where: { reviewId } })).toBe(0);
    await expect(setReviewHelpfulVote(db, voter, input)).rejects.toThrow(
      "review is unavailable",
    );
  });

  it("sorts by helpful count before paginating with deterministic ties", async () => {
    const { id: titleId } = await title();
    const authors = await Promise.all(
      Array.from({ length: 12 }, () => viewer()),
    );
    const votes = await Promise.all([viewer(), viewer()]);
    const rows = await Promise.all(
      authors.map((author, i) =>
        db.review.create({
          data: {
            userId: author.user.id,
            titleId,
            text: `Sort fixture ${i}`,
            createdAt: new Date("2025-01-01"),
          },
          select: { id: true },
        }),
      ),
    );
    const ids = rows
      .map(({ id }) => id)
      .sort()
      .reverse();
    const winner = ids.at(-1)!;
    const runner = ids.at(-2)!;
    await setReviewHelpfulVote(db, votes[0], {
      reviewId: runner,
      enabled: true,
    });
    await setReviewHelpfulVote(db, votes[0], {
      reviewId: winner,
      enabled: true,
    });
    await setReviewHelpfulVote(db, votes[1], {
      reviewId: winner,
      enabled: true,
    });
    const firstPage = await getTitleReviews(db, titleId, votes[1], {
      sort: "most-helpful",
    });
    const secondPage = await getTitleReviews(db, titleId, null, {
      sort: "most-helpful",
      page: 2,
    });
    expect(firstPage).toMatchObject({
      total: 12,
      page: 1,
      pageCount: 2,
      items: [
        { id: winner, helpfulCount: 2, viewerHasVoted: true },
        { id: runner, helpfulCount: 1, viewerHasVoted: false },
        ...ids
          .slice(0, 8)
          .map((id) => ({ id, helpfulCount: 0, viewerHasVoted: false })),
      ],
    });
    expect(secondPage?.items.map(({ id }) => id)).toEqual(ids.slice(8, 10));
  });
});
