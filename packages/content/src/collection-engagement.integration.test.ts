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

import {
  listBookmarkedCollections,
  listCreatedCollectionCards,
  listPublicCollections,
  listPublicProfileCollections,
} from "./collection-discovery.ts";
import {
  getCollectionEngagement,
  setCollectionBookmark,
  setCollectionLike,
} from "./collection-engagement.ts";
import { addCollectionItems } from "./collection-items.ts";
import {
  createCollection,
  deleteCollection,
  updateCollection,
} from "./collections.ts";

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
const users: string[] = [];
const titles: string[] = [];

async function member(verified = true) {
  const username = `list_${randomUUID().slice(0, 8)}`;
  const user = await db.user.create({
    data: {
      email: `${username}@example.test`,
      emailVerified: verified ? new Date() : null,
      profile: {
        create: {
          username,
          displayName: username,
          onboardingCompletedAt: new Date(),
        },
      },
    },
    select: { id: true, emailVerified: true, status: true },
  });
  users.push(user.id);
  return { user: { ...user, username }, expires: "2099-01-01T00:00:00Z" };
}

function title(kind: "GAME" | "SERIES") {
  const id = randomUUID();
  titles.push(id);
  return db.title.create({
    data: {
      id,
      slug: id,
      title: `Discovery ${id}`,
      type: kind,
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
      ...(kind === "SERIES"
        ? { isAnime: true, series: { create: {} } }
        : { game: { create: {} } }),
    },
    select: { id: true },
  });
}

describe.skipIf(!enabled)(
  "collection engagement and discovery PostgreSQL",
  () => {
    beforeAll(async () => {
      ({ db } = await import("@townhawll/db"));
      await db.$connect();
    });
    beforeEach(() => {
      vi.mocked(takeRateLimit).mockReset();
      vi.mocked(takeRateLimit).mockResolvedValue({
        allowed: true,
        remaining: 29,
        retryAfterSeconds: 60,
      });
    });
    afterAll(async () => {
      if (!db) return;
      await db.user.deleteMany({ where: { id: { in: users } } });
      await db.title.deleteMany({ where: { id: { in: titles } } });
      await db.$disconnect();
    });

    it("makes concurrent likes and bookmarks idempotent and keeps bookmarks viewer-private", async () => {
      const [owner, viewer, stranger] = await Promise.all([
        member(),
        member(),
        member(),
      ]);
      const { id, slug } = await createCollection(db, owner, {
        name: "Lists",
        visibility: "UNLISTED",
      });
      const change = { collectionId: id, enabled: true };
      const outcomes = await Promise.all([
        setCollectionLike(db, viewer, change),
        setCollectionLike(db, viewer, change),
        setCollectionBookmark(db, viewer, change),
        setCollectionBookmark(db, viewer, change),
      ]);
      expect(outcomes).toEqual([
        { liked: true, likeCount: 1 },
        { liked: true, likeCount: 1 },
        { bookmarked: true },
        { bookmarked: true },
      ]);
      expect(await getCollectionEngagement(db, { slug }, viewer)).toEqual({
        liked: true,
        bookmarked: true,
        likeCount: 1,
      });
      expect(await getCollectionEngagement(db, { id }, stranger)).toEqual({
        liked: false,
        bookmarked: false,
        likeCount: 1,
      });
      expect(
        await listBookmarkedCollections(db, viewer, { pageSize: 1 }),
      ).toMatchObject({
        total: 1,
        pageSize: 1,
        items: [{ id, bookmarked: true }],
      });
      expect(
        await listBookmarkedCollections(db, viewer, { page: 2, pageSize: 1 }),
      ).toMatchObject({ total: 1, page: 2, items: [] });
      expect(
        await listBookmarkedCollections(db, viewer, { query: "lIsTs" }),
      ).toMatchObject({ total: 1, items: [{ id }] });
      expect(
        await listBookmarkedCollections(db, viewer, { query: "unmatched" }),
      ).toMatchObject({ total: 0, items: [] });
      expect(await listBookmarkedCollections(db, stranger)).toMatchObject({
        total: 0,
        items: [],
      });
      await expect(listBookmarkedCollections(db, null)).rejects.toThrow(
        "Authentication is required",
      );

      expect(
        await setCollectionLike(db, viewer, { ...change, enabled: false }),
      ).toEqual({ liked: false, likeCount: 0 });
      expect(
        await setCollectionLike(db, viewer, { ...change, enabled: false }),
      ).toEqual({ liked: false, likeCount: 0 });
      expect(await getCollectionEngagement(db, { id }, viewer)).toEqual({
        liked: false,
        bookmarked: true,
        likeCount: 0,
      });
      await setCollectionLike(db, viewer, change);
      await setCollectionBookmark(db, viewer, { ...change, enabled: false });
      await setCollectionBookmark(db, viewer, { ...change, enabled: false });
      expect(await getCollectionEngagement(db, { id }, viewer)).toEqual({
        liked: true,
        bookmarked: false,
        likeCount: 1,
      });
      expect(
        await db.libraryEntry.count({ where: { userId: viewer.user.id } }),
      ).toBe(0);
    });

    it("requires verified eligible users, blocks self-engagement, and hides unavailable bookmarks", async () => {
      const [owner, viewer, unverified] = await Promise.all([
        member(),
        member(),
        member(false),
      ]);
      const { id } = await createCollection(db, owner, {
        name: "Protected",
        visibility: "PUBLIC",
      });
      const input = { collectionId: id, enabled: true };
      await expect(setCollectionLike(db, null, input)).rejects.toThrow(
        "Authentication is required",
      );
      await expect(
        setCollectionBookmark(db, unverified, input),
      ).rejects.toThrow("Email verification is required");
      await expect(setCollectionLike(db, owner, input)).rejects.toMatchObject({
        code: "OWN_COLLECTION",
      });
      await expect(
        setCollectionBookmark(db, owner, input),
      ).rejects.toMatchObject({ code: "OWN_COLLECTION" });
      vi.mocked(takeRateLimit).mockResolvedValueOnce({
        allowed: false,
        remaining: 0,
        retryAfterSeconds: 11,
      });
      await expect(setCollectionLike(db, viewer, input)).rejects.toMatchObject({
        code: "RATE_LIMITED",
        retryAfterSeconds: 11,
      });
      await setCollectionBookmark(db, viewer, input);
      await setCollectionLike(db, viewer, input);
      await db.user.update({
        where: { id: viewer.user.id },
        data: { status: "RESTRICTED" },
      });
      await expect(setCollectionLike(db, viewer, input)).rejects.toThrow(
        CommunityRestrictedError,
      );
      expect(
        await setCollectionLike(db, viewer, { ...input, enabled: false }),
      ).toEqual({ liked: false, likeCount: 0 });
      await updateCollection(db, owner, { id, visibility: "PRIVATE" });
      expect(await getCollectionEngagement(db, { id }, viewer)).toBeNull();
      expect(await listBookmarkedCollections(db, viewer)).toMatchObject({
        total: 0,
        items: [],
      });
      await expect(
        setCollectionBookmark(db, viewer, input),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await updateCollection(db, owner, { id, visibility: "PUBLIC" });
      expect(await listBookmarkedCollections(db, viewer)).toMatchObject({
        total: 1,
        items: [{ id }],
      });
      await db.user.update({
        where: { id: owner.user.id },
        data: { status: "SUSPENDED" },
      });
      expect(await listBookmarkedCollections(db, viewer)).toMatchObject({
        total: 0,
        items: [],
      });
      await db.user.update({
        where: { id: owner.user.id },
        data: { status: "ACTIVE" },
      });
      await deleteCollection(db, owner, id);
      expect(await listBookmarkedCollections(db, viewer)).toMatchObject({
        total: 0,
        items: [],
      });
      await expect(
        setCollectionLike(db, viewer, { ...input, enabled: false }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("filters, sorts and paginates public cards and honors profile activity privacy", async () => {
      const [owner, viewer, game, anime] = await Promise.all([
        member(),
        member(),
        title("GAME"),
        title("SERIES"),
      ]);
      const query = randomUUID().slice(0, 12);
      const older = await createCollection(db, owner, {
        name: `Older ${query}`,
        visibility: "PUBLIC",
      });
      const newer = await createCollection(db, owner, {
        name: "Newer",
        description: `More ${query}`,
        visibility: "PUBLIC",
      });
      const secret = await createCollection(db, owner, {
        name: `Unlisted ${query}`,
        visibility: "UNLISTED",
      });
      await createCollection(db, owner, { name: `Private ${query}` });
      await addCollectionItems(db, owner, {
        collectionId: older.id,
        titleIds: [game.id, anime.id],
      });
      await addCollectionItems(db, owner, {
        collectionId: newer.id,
        titleIds: [game.id],
      });
      await setCollectionLike(db, viewer, {
        collectionId: older.id,
        enabled: true,
      });
      await setCollectionBookmark(db, viewer, {
        collectionId: secret.id,
        enabled: true,
      });
      await db.collection.update({
        where: { id: older.id },
        data: {
          createdAt: new Date("2020-01-01"),
          updatedAt: new Date("2025-01-01"),
        },
      });
      await db.collection.update({
        where: { id: newer.id },
        data: {
          createdAt: new Date("2021-01-01"),
          updatedAt: new Date("2024-01-01"),
        },
      });
      expect(
        await listPublicCollections(db, { query, pageSize: 1 }),
      ).toMatchObject({ total: 2, items: [{ id: newer.id }] });
      expect(
        await listPublicCollections(
          db,
          { query, pageSize: 1, page: 2 },
          viewer,
        ),
      ).toMatchObject({
        total: 2,
        page: 2,
        items: [
          {
            id: older.id,
            titleCount: 2,
            likeCount: 1,
            liked: true,
            bookmarked: false,
            coverUrl: null,
            creator: { username: owner.user.username },
          },
        ],
      });
      for (const sort of ["updated", "most-liked"] as const)
        expect(
          await listPublicCollections(db, { query, sort, pageSize: 1 }),
        ).toMatchObject({ items: [{ id: older.id }] });
      expect(
        await listPublicCollections(db, { query, kind: "ANIME" }),
      ).toMatchObject({ total: 1, items: [{ id: older.id }] });
      await db.title.update({
        where: { id: anime.id },
        data: { publicationStatus: "ARCHIVED" },
      });
      expect(
        await listPublicCollections(db, { query, kind: "ANIME" }),
      ).toMatchObject({ total: 0 });
      expect(
        await listPublicCollections(db, { query, sort: "most-liked" }),
      ).toMatchObject({
        items: [
          { id: older.id, titleCount: 1 },
          { id: newer.id, titleCount: 1 },
        ],
      });
      expect(
        await listCreatedCollectionCards(db, owner, { query }),
      ).toMatchObject({ total: 4 });
      expect(
        await listPublicProfileCollections(
          db,
          owner.user.id,
          { query },
          viewer,
        ),
      ).toMatchObject({ total: 2 });
      await db.profile.update({
        where: { userId: owner.user.id },
        data: { activityPublic: false },
      });
      expect(
        await listPublicProfileCollections(
          db,
          owner.user.id,
          { query },
          viewer,
        ),
      ).toMatchObject({ total: 0, items: [] });
      expect(
        await listPublicProfileCollections(db, owner.user.id, { query }, owner),
      ).toMatchObject({ total: 2 });
      expect(await listPublicCollections(db, { query })).toMatchObject({
        total: 2,
      });
    });
  },
);
