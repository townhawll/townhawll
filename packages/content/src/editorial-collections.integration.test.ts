import {
  cleanCoversFixture,
  processCoverFixture,
} from "./cover-processing.fixture.ts";
import { randomUUID } from "node:crypto";
import { getEffectivePermissions } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { takeRateLimit } from "@townhawll/cache";
import type {
  PrivateObjectStorage,
  ReadObjectResult,
} from "@townhawll/storage";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { readCollectionCover } from "./collection-covers.ts";
import {
  getCollectionCard,
  listBookmarkedCollections,
  listPublicCollections,
  searchPublicCollections,
} from "./collection-discovery.ts";
import {
  setCollectionBookmark,
  setCollectionLike,
} from "./collection-engagement.ts";
import { addCollectionItems, listCollectionItems } from "./collection-items.ts";
import {
  createCollection,
  deleteCollection,
  updateCollection,
} from "./collections.ts";
import { editorialCollectionsAdmin as admin } from "./editorial-collections.ts";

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

describe.skipIf(!enabled)("editorial collections PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
    vi.mocked(takeRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 10,
      retryAfterSeconds: 60,
    });
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("keeps official ownership and administration separate from community users", async () => {
    const marker = randomUUID();
    const user = await db.user.create({
      data: { email: `${marker}@example.test`, emailVerified: new Date() },
      select: { id: true, email: true, emailVerified: true, status: true },
    });
    const session = {
      user: { ...user, username: null },
      expires: "2099-01-01T00:00:00Z",
    };
    const makeStaff = (roles: StaffContext["roles"]): StaffContext => ({
      accountStatus: "ACTIVE",
      email: user.email,
      name: null,
      userId: user.id,
      username: null,
      roles,
      permissions: getEffectivePermissions(roles),
    });
    const actor = makeStaff(["CONTENT_EDITOR"]);
    const unauthorized = makeStaff(["MODERATOR"]);
    const reason = "Verify editorial lifecycle.";
    const payload = { name: marker, description: "Editorial draft." };

    await expect(admin.create(unauthorized, payload, reason)).rejects.toThrow();
    const { id, slug } = await admin.create(actor, payload, reason);
    const community = await createCollection(db, session, {
      name: marker,
      visibility: "PUBLIC",
    });
    expect(
      await db.collection.findUnique({
        where: { id },
        select: { ownerId: true },
      }),
    ).toEqual({ ownerId: null });
    expect(await admin.read(actor, id)).toMatchObject({
      publishedAt: null,
      featured: false,
      ...payload,
    });
    await expect(admin.read(unauthorized, id)).rejects.toThrow();
    await expect(
      admin.mutate(actor, community.id, { action: "publish" }, reason),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      updateCollection(db, session, { id, name: "Unauthorized" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteCollection(db, session, id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      admin.mutate(actor, id, { action: "feature" }, reason),
    ).rejects.toThrow("Publish the collection");
    const getPublic = () => getCollectionCard(db, { slug });
    expect(await getPublic()).toBeNull();
    expect(await searchPublicCollections(db, { query: marker })).toMatchObject([
      { id: community.id, source: "COMMUNITY" },
    ]);

    const objects = new Map<string, ReadObjectResult>();
    const storage: PrivateObjectStorage = {
      uploadObject({ key, body, contentType }) {
        objects.set(key, { body, contentType });
        return Promise.resolve();
      },
      readObject(key) {
        return Promise.resolve(objects.get(key) ?? null);
      },
      deleteObject(key) {
        objects.delete(key);
        return Promise.resolve();
      },
    };
    const bytes = await sharp({
      create: { width: 320, height: 180, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer();
    const input = { collectionId: id, bytes, claimedContentType: "image/png" };
    await expect(
      admin.updateCover(unauthorized, input, reason, storage),
    ).rejects.toThrow();
    expect(objects.size).toBe(0);
    const uploaded = await admin.updateCover(actor, input, reason, storage);
    expect(await processCoverFixture(db, storage, uploaded)).toMatchObject({
      outcome: "ACTIVATED",
    });
    expect(await admin.cover(actor, id, storage)).toMatchObject({
      contentType: "image/webp",
    });
    expect(await readCollectionCover(db, id, null, storage)).toBeNull();

    const titles = await Promise.all(
      (["GAME", "MOVIE", "SERIES"] as const).map((type) => {
        const titleId = randomUUID();
        return db.title.create({
          data: {
            id: titleId,
            slug: titleId,
            title: `${marker} ${type}`,
            type,
            isAnime: type === "SERIES",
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
      }),
    );
    const titleIds = titles.map(({ id }) => id);
    await expect(
      addCollectionItems(db, session, { collectionId: id, titleIds }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await admin.mutate(
      actor,
      id,
      { action: "edit", ...payload, description: "Curated across formats." },
      reason,
    );
    await admin.mutate(actor, id, { action: "add", titleIds }, reason);
    await expect(
      admin.mutate(
        actor,
        id,
        { action: "reorder", titleIds: titleIds.slice(1) },
        reason,
      ),
    ).rejects.toMatchObject({ code: "INVALID_ORDER" });
    await admin.mutate(
      actor,
      id,
      { action: "reorder", titleIds: [...titleIds].reverse() },
      reason,
    );
    await admin.mutate(actor, id, { action: "publish" }, reason);
    const replacement = await admin.updateCover(actor, input, reason, storage);
    expect(await processCoverFixture(db, storage, replacement)).toMatchObject({
      outcome: "ACTIVATED",
    });
    expect(objects.size).toBe(1);
    expect(await readCollectionCover(db, id, null, storage)).toMatchObject({
      contentType: "image/webp",
    });
    await admin.mutate(actor, id, { action: "feature" }, reason);
    expect(await getPublic()).toMatchObject({
      ownerId: null,
      card: {
        source: "EDITORIAL",
        creator: null,
        titleCount: 3,
        visibility: "PUBLIC",
      },
    });
    expect(
      await admin.list(actor, { query: marker, status: "published" }),
    ).toMatchObject({ total: 1, items: [{ id, featured: true }] });
    expect(
      await listPublicCollections(db, {
        query: marker,
        kind: "ANIME",
        source: "EDITORIAL",
        featured: true,
      }),
    ).toMatchObject({ items: [{ id }] });
    expect(
      (await listCollectionItems(db, { id }))?.items.map((title) => title.id),
    ).toEqual([...titleIds].reverse());
    await db.title.update({
      where: { id: titleIds[1]! },
      data: { deletedAt: new Date() },
    });
    expect(await getPublic()).toMatchObject({ card: { titleCount: 2 } });
    expect(
      (await listCollectionItems(db, { id }))?.items.map((title) => title.id),
    ).toEqual([titleIds[2], titleIds[0]]);
    await admin.mutate(
      actor,
      id,
      { action: "remove", titleId: titleIds[1] },
      reason,
    );

    const engagement = { collectionId: id, enabled: true };
    expect(await setCollectionLike(db, session, engagement)).toEqual({
      liked: true,
      likeCount: 1,
    });
    expect(await setCollectionBookmark(db, session, engagement)).toEqual({
      bookmarked: true,
    });
    expect(
      await listBookmarkedCollections(db, session, { query: marker }),
    ).toMatchObject({ items: [{ id }] });
    await admin.mutate(actor, id, { action: "unfeature" }, reason);
    expect(
      await listPublicCollections(db, { query: marker, featured: true }),
    ).toMatchObject({ items: [] });
    await admin.mutate(actor, id, { action: "feature" }, reason);
    await admin.mutate(actor, id, { action: "unpublish" }, reason);
    expect(await admin.read(actor, id)).toMatchObject({
      publishedAt: null,
      featured: false,
    });
    expect(await getPublic()).toBeNull();
    expect(await listCollectionItems(db, { id })).toBeNull();
    expect(await readCollectionCover(db, id, null, storage)).toBeNull();
    await admin.updateCover(actor, { collectionId: id }, reason, storage);
    await cleanCoversFixture(db, storage);
    expect(objects.size).toBe(0);
    expect(await admin.cover(actor, id, storage)).toBeNull();
    expect(
      await listBookmarkedCollections(db, session, { query: marker }),
    ).toMatchObject({ items: [] });
    expect(await searchPublicCollections(db, { query: marker })).toMatchObject([
      { id: community.id },
    ]);
    await expect(
      setCollectionLike(db, session, engagement),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await admin.mutate(actor, id, { action: "publish" }, reason);
    await admin.mutate(actor, id, { action: "delete" }, reason);
    expect(await getPublic()).toBeNull();
    expect(await admin.read(actor, id)).toBeNull();
    expect(await listBookmarkedCollections(db, session)).toMatchObject({
      items: [],
    });
    expect(await getCollectionCard(db, { slug: community.slug })).toMatchObject(
      { ownerId: user.id },
    );

    const audit = await db.adminAuditEvent.findMany({
      where: { targetId: id, actorId: user.id },
    });
    expect(audit).toHaveLength(15);
    expect(audit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "collection.editorial.edit",
          reason,
          changes: {
            editorialCollection: {
              nameChanged: false,
              descriptionChanged: true,
            },
          },
        }),
        expect.objectContaining({
          action: "collection.editorial.delete",
          reason,
        }),
      ]),
    );
  });
});
