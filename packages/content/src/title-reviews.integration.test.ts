import { randomUUID } from "node:crypto";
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

import { removeTitleRating, setTitleRating } from "./audience-pulse.ts";
import {
  createTitleReview,
  deleteTitleReview,
  editTitleReview,
  getTitleReviews,
  getViewerTitleReview,
  revealTitleReview,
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
      "account is unavailable",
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
});
