import {
  cleanCoversFixture,
  processCoverFixture,
} from "./cover-processing.fixture.ts";
import { randomUUID } from "node:crypto";
import {
  isPublicMediaObjectKey,
  type PrivateObjectStorage,
  type ReadObjectResult,
} from "@townhawll/storage";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  readCollectionCover,
  removeCollectionCover,
  replaceCollectionCover,
} from "./collection-covers.ts";
import {
  addCollectionItem,
  addCollectionItems,
  listCollectionItems,
  listOwnCollectionsForTitle,
  removeCollectionItem,
  reorderCollectionItems,
} from "./collection-items.ts";
import {
  createCollection,
  deleteCollection,
  getCollection,
  updateCollection,
} from "./collections.ts";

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
const ownerIds: string[] = [];
const titleIds: string[] = [];

async function account() {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, emailVerified: new Date() },
    select: { id: true, status: true, emailVerified: true },
  });
  ownerIds.push(user.id);
  return { user: { ...user, username: null }, expires: "2099-01-01T00:00:00Z" };
}

function titleFixture(
  type: "GAME" | "MOVIE" | "SERIES" = "GAME",
  publicationStatus: "PUBLISHED" | "DRAFT" | "ARCHIVED" = "PUBLISHED",
  isAnime = false,
  deletedAt: Date | null = null,
) {
  const id = randomUUID();
  titleIds.push(id);
  return {
    id,
    slug: id,
    title: `Collections ${id}`,
    type,
    isAnime,
    publicationStatus,
    deletedAt,
    reviewStatus: "APPROVED" as const,
  };
}

function insertTitle(fixture: ReturnType<typeof titleFixture>) {
  return db.title.create({
    data: {
      ...fixture,
      ...(fixture.type === "GAME" && { game: { create: {} } }),
      ...(fixture.type === "MOVIE" && { movie: { create: {} } }),
      ...(fixture.type === "SERIES" && { series: { create: {} } }),
    },
  });
}

function storedOrder(collectionId: string) {
  return db.collectionItem.findMany({
    where: { collectionId },
    orderBy: { position: "asc" },
    select: { titleId: true, position: true, createdAt: true },
  });
}

function coverStorage() {
  const objects = new Map<string, ReadObjectResult>();
  const storage = {
    uploadObject: vi.fn<PrivateObjectStorage["uploadObject"]>((input) => {
      objects.set(input.key, {
        body: input.body,
        contentType: input.contentType,
      });
      return Promise.resolve();
    }),
    deleteObject: vi.fn<PrivateObjectStorage["deleteObject"]>((key) => {
      objects.delete(key);
      return Promise.resolve();
    }),
    readObject: vi.fn<PrivateObjectStorage["readObject"]>((key) =>
      Promise.resolve(objects.get(key) ?? null),
    ),
  };
  return { objects, storage };
}

function coverBytes(width = 320, height = 180) {
  return sharp({ create: { width, height, channels: 3, background: "red" } })
    .png()
    .toBuffer();
}

describe.skipIf(!enabled)("collection management PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });

  afterAll(async () => {
    if (!db) return;
    await db.user.deleteMany({ where: { id: { in: ownerIds } } });
    await db.title.deleteMany({ where: { id: { in: titleIds } } });
    await db.$disconnect();
  });

  it("appends single and bulk additions once, paginates cards and keeps Library independent", async () => {
    const owner = await account();
    const { id: collectionId } = await createCollection(db, owner, {
      name: "Mixed",
    });
    const game = titleFixture();
    const movie = titleFixture("MOVIE");
    const show = titleFixture("SERIES", "PUBLISHED", true);
    await Promise.all([game, movie, show].map(insertTitle));
    const initialDate = new Date("2020-01-01");
    await db.collection.update({
      where: { id: collectionId },
      data: { updatedAt: initialDate },
    });
    expect(
      await addCollectionItem(db, owner, { collectionId, titleId: game.id }),
    ).toEqual({ addedTitleIds: [game.id] });
    expect(
      await addCollectionItems(db, owner, {
        collectionId,
        titleIds: [movie.id, game.id, movie.id, show.id],
      }),
    ).toEqual({ addedTitleIds: [movie.id, show.id] });
    const updated = await getCollection(db, { id: collectionId }, owner);
    expect(new Date(updated!.updatedAt).getTime()).toBeGreaterThan(
      initialDate.getTime(),
    );
    expect(
      await addCollectionItem(db, owner, { collectionId, titleId: game.id }),
    ).toEqual({ addedTitleIds: [] });
    expect(await getCollection(db, { id: collectionId }, owner)).toEqual(
      updated,
    );
    expect(
      await listCollectionItems(db, { id: collectionId }, owner, {
        page: 2,
        pageSize: 2,
      }),
    ).toMatchObject({
      total: 3,
      page: 2,
      items: [{ id: show.id, kind: "SERIES", isAnime: true }],
    });
    expect(await listOwnCollectionsForTitle(db, owner, movie.id)).toMatchObject(
      [{ id: collectionId, containsTitle: true }],
    );

    await db.libraryEntry.create({
      data: { userId: owner.user.id, titleId: movie.id, status: "WATCHED" },
    });
    const timestamps = await storedOrder(collectionId);
    expect(
      await listCollectionItems(db, { id: collectionId }, owner, {
        pageSize: 200,
      }),
    ).toMatchObject({
      completedTitleIds: [movie.id],
      addedAtByTitleId: Object.fromEntries(
        timestamps.map(({ titleId, createdAt }) => [
          titleId,
          createdAt.toISOString(),
        ]),
      ),
    });
    expect(
      await removeCollectionItem(db, owner, {
        collectionId,
        titleId: movie.id,
      }),
    ).toEqual({ removed: true });
    expect(
      await removeCollectionItem(db, owner, {
        collectionId,
        titleId: movie.id,
      }),
    ).toEqual({ removed: false });
    expect(await storedOrder(collectionId)).toMatchObject([
      { titleId: game.id, position: 0 },
      { titleId: show.id, position: 1 },
    ]);
    expect(await listOwnCollectionsForTitle(db, owner, movie.id)).toMatchObject(
      [{ id: collectionId, containsTitle: false }],
    );
    expect(
      await db.libraryEntry.findMany({ where: { userId: owner.user.id } }),
    ).toMatchObject([{ titleId: movie.id, status: "WATCHED" }]);
  });

  it("rejects unavailable bulk members and enforces ownership, lifecycle and visibility on reads", async () => {
    const owner = await account();
    const visitor = await account();
    const { id: collectionId, slug } = await createCollection(db, owner, {
      name: "Protected",
    });
    const movie = titleFixture("MOVIE");
    const draft = titleFixture("GAME", "DRAFT");
    const archived = titleFixture("SERIES", "ARCHIVED");
    const deleted = titleFixture("MOVIE", "PUBLISHED", false, new Date());
    await Promise.all([movie, draft, archived, deleted].map(insertTitle));
    for (const title of [draft, archived, deleted]) {
      await expect(
        addCollectionItems(db, owner, {
          collectionId,
          titleIds: [movie.id, title.id],
        }),
      ).rejects.toMatchObject({ code: "TITLE_UNAVAILABLE" });
    }
    expect(await storedOrder(collectionId)).toEqual([]);
    await expect(
      addCollectionItem(db, visitor, { collectionId, titleId: movie.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await addCollectionItem(db, owner, { collectionId, titleId: movie.id });
    expect(await listCollectionItems(db, { slug }, visitor)).toBeNull();
    expect(await listOwnCollectionsForTitle(db, visitor, movie.id)).toEqual([]);
    await updateCollection(db, owner, {
      id: collectionId,
      visibility: "UNLISTED",
    });
    expect(await listCollectionItems(db, { slug })).toMatchObject({ total: 1 });
    await db.title.update({
      where: { id: movie.id },
      data: { publicationStatus: "ARCHIVED" },
    });
    expect(await listCollectionItems(db, { slug })).toMatchObject({
      total: 0,
      items: [],
    });
    expect(await listOwnCollectionsForTitle(db, owner, movie.id)).toMatchObject(
      [{ id: collectionId, containsTitle: false }],
    );
    await deleteCollection(db, owner, collectionId);
    expect(await listCollectionItems(db, { slug }, owner)).toBeNull();
    await expect(
      removeCollectionItem(db, owner, { collectionId, titleId: movie.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("validates and atomically reorders visible members while leaving hidden members in place", async () => {
    const owner = await account();
    const { id: collectionId } = await createCollection(db, owner, {
      name: "Order",
    });
    const first = titleFixture();
    const hidden = titleFixture();
    const last = titleFixture();
    const foreign = titleFixture();
    await Promise.all([first, hidden, last, foreign].map(insertTitle));
    await addCollectionItems(db, owner, {
      collectionId,
      titleIds: [first.id, hidden.id, last.id],
    });
    await db.title.update({
      where: { id: hidden.id },
      data: { publicationStatus: "ARCHIVED" },
    });
    const before = await storedOrder(collectionId);
    for (const ids of [
      [first.id],
      [foreign.id, last.id],
      [hidden.id, first.id, last.id],
    ]) {
      await expect(
        reorderCollectionItems(db, owner, { collectionId, titleIds: ids }),
      ).rejects.toMatchObject({ code: "INVALID_ORDER" });
    }
    expect(() =>
      reorderCollectionItems(db, owner, {
        collectionId,
        titleIds: [first.id, first.id],
      }),
    ).toThrow("Each title in the order must be unique.");
    expect(await storedOrder(collectionId)).toEqual(before);
    expect(
      await reorderCollectionItems(db, owner, {
        collectionId,
        titleIds: [last.id, first.id],
      }),
    ).toEqual({ changed: true });
    expect(await storedOrder(collectionId)).toEqual([
      { ...before[2], position: 0 },
      before[1],
      { ...before[0], position: 2 },
    ]);
  });

  it("serializes concurrent additions at the 200-title cap", async () => {
    const owner = await account();
    const { id: collectionId } = await createCollection(db, owner, {
      name: "Limit",
    });
    const existing = Array.from({ length: 199 }, () =>
      titleFixture("GAME", "DRAFT"),
    );
    const first = titleFixture();
    const second = titleFixture();
    await db.title.createMany({ data: existing });
    await Promise.all([first, second].map(insertTitle));
    await db.collectionItem.createMany({
      data: existing.map(({ id }, position) => ({
        collectionId,
        titleId: id,
        position,
      })),
    });
    const results = await Promise.allSettled(
      [first, second].map(({ id }) =>
        addCollectionItem(db, owner, { collectionId, titleId: id }),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const failure = results.find((result) => result.status === "rejected");
    expect(failure?.reason).toMatchObject({ code: "LIMIT_REACHED" });
    expect(await db.collectionItem.count({ where: { collectionId } })).toBe(
      200,
    );
  });

  it("validates, protects, replaces and removes private cover objects", async () => {
    const owner = await account();
    const other = await account();
    const { id: collectionId } = await createCollection(db, owner, {
      name: "Cover",
    });
    const { storage, objects } = coverStorage();
    const input = {
      collectionId,
      bytes: await coverBytes(),
      claimedContentType: "image/png",
    };
    await expect(
      replaceCollectionCover(db, other, input, storage),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      removeCollectionCover(db, other, collectionId),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    for (const invalid of [
      { ...input, bytes: new Uint8Array([1, 2, 3]) },
      { ...input, bytes: new Uint8Array(5 * 1024 * 1024 + 1) },
      { ...input, claimedContentType: "image/jpeg" },
    ]) {
      await expect(
        replaceCollectionCover(db, owner, invalid, storage),
      ).rejects.toMatchObject({ code: "INVALID_FILE" });
    }
    expect(storage.uploadObject).not.toHaveBeenCalled();
    const invalidSize = await replaceCollectionCover(
      db,
      owner,
      { ...input, bytes: await coverBytes(32, 18) },
      storage,
    );
    expect(await processCoverFixture(db, storage, invalidSize)).toMatchObject({
      ok: false,
      code: "INVALID_COVER_IMAGE",
      retryable: false,
    });
    await cleanCoversFixture(db, storage);
    expect(objects.size).toBe(0);
    const original = await replaceCollectionCover(db, owner, input, storage);
    expect(
      await readCollectionCover(db, collectionId, owner, storage),
    ).toBeNull();
    expect(await processCoverFixture(db, storage, original)).toMatchObject({
      outcome: "ACTIVATED",
    });
    const [key] = objects.keys();
    storage.readObject.mockClear();
    expect(isPublicMediaObjectKey(key!)).toBe(false);
    expect(
      await readCollectionCover(db, collectionId, null, storage),
    ).toBeNull();
    expect(storage.readObject).not.toHaveBeenCalled();
    const image = await readCollectionCover(db, collectionId, owner, storage);
    expect(await sharp(image!.body).metadata()).toMatchObject({
      format: "webp",
      width: 320,
      height: 180,
    });

    await updateCollection(db, owner, {
      id: collectionId,
      visibility: "PUBLIC",
    });
    expect(await readCollectionCover(db, collectionId, null, storage)).toEqual(
      image,
    );
    await updateCollection(db, owner, {
      id: collectionId,
      visibility: "PRIVATE",
    });
    expect(
      await readCollectionCover(db, collectionId, null, storage),
    ).toBeNull();
    storage.uploadObject.mockRejectedValueOnce(new Error("Upload failed"));
    await expect(
      replaceCollectionCover(db, owner, input, storage),
    ).rejects.toThrow("Upload failed");
    expect(await readCollectionCover(db, collectionId, owner, storage)).toEqual(
      image,
    );
    const replacement = await replaceCollectionCover(db, owner, input, storage);
    expect(replacement.jobId).not.toBe(original.jobId);
    expect(await readCollectionCover(db, collectionId, owner, storage)).toEqual(
      image,
    );
    expect(await processCoverFixture(db, storage, replacement)).toMatchObject({
      outcome: "ACTIVATED",
    });
    expect(storage.deleteObject).toHaveBeenCalledWith(key);
    expect(objects.size).toBe(1);
    expect(await removeCollectionCover(db, owner, collectionId)).toEqual({
      removed: true,
      coverUrl: null,
    });
    expect(
      await readCollectionCover(db, collectionId, owner, storage),
    ).toBeNull();
    await cleanCoversFixture(db, storage);
    expect(objects.size).toBe(0);
  });

  it("cleans the losing cover upload when a concurrent replacement wins", async () => {
    const owner = await account();
    const { id: collectionId } = await createCollection(db, owner, {
      name: "Cover race",
    });
    const { storage, objects } = coverStorage();
    const input = { collectionId, bytes: await coverBytes() };
    storage.uploadObject.mockImplementationOnce(async (upload) => {
      objects.set(upload.key, {
        body: upload.body,
        contentType: upload.contentType,
      });
      const winner = await replaceCollectionCover(db, owner, input, storage);
      expect(await processCoverFixture(db, storage, winner)).toMatchObject({
        outcome: "ACTIVATED",
      });
    });
    const superseded = await replaceCollectionCover(db, owner, input, storage);
    expect(await processCoverFixture(db, storage, superseded)).toMatchObject({
      outcome: "STALE",
    });
    await db.coverMediaJob.update({
      where: { id: superseded.jobId },
      data: { cleanupAfter: new Date() },
    });
    await cleanCoversFixture(db, storage);
    expect(objects.size).toBe(1);
    expect(
      await readCollectionCover(db, collectionId, owner, storage),
    ).not.toBeNull();
  });
  it("retries transient optimizer failures and fences activation after removal", async () => {
    const owner = await account();
    const { id: collectionId } = await createCollection(db, owner, {
      name: "Fenced cover",
    });
    const { storage, objects } = coverStorage();
    const input = { collectionId, bytes: await coverBytes() };
    const upload = await replaceCollectionCover(db, owner, input, storage);
    storage.uploadObject.mockRejectedValueOnce(
      new Error("Storage unavailable"),
    );
    expect(await processCoverFixture(db, storage, upload)).toMatchObject({
      ok: false,
      retryable: true,
    });
    expect(
      await readCollectionCover(db, collectionId, owner, storage),
    ).toBeNull();
    expect(objects.size).toBe(1);
    expect(await processCoverFixture(db, storage, upload)).toMatchObject({
      outcome: "ACTIVATED",
    });
    expect(await processCoverFixture(db, storage, upload)).toMatchObject({
      outcome: "STALE",
    });
    expect(objects.size).toBe(1);

    const replacement = await replaceCollectionCover(db, owner, input, storage);
    storage.uploadObject.mockImplementationOnce(async (image) => {
      objects.set(image.key, {
        body: image.body,
        contentType: image.contentType,
      });
      await removeCollectionCover(db, owner, collectionId);
    });
    expect(await processCoverFixture(db, storage, replacement)).toMatchObject({
      outcome: "STALE",
    });
    expect(
      await readCollectionCover(db, collectionId, owner, storage),
    ).toBeNull();
    await db.coverMediaJob.update({
      where: { id: replacement.jobId },
      data: { cleanupAfter: new Date() },
    });
    await cleanCoversFixture(db, storage);
    expect(objects.size).toBe(0);
  });
});
