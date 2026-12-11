import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createCollection,
  deleteCollection,
  getCollection,
  listOwnCollections,
  maxCollectionsPerOwner,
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

async function account(verified = true) {
  const user = await db.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      emailVerified: verified ? new Date() : null,
    },
    select: { id: true, status: true, emailVerified: true },
  });
  return { user: { ...user, username: null }, expires: "2099-01-01T00:00:00Z" };
}

describe.skipIf(!enabled)("user collections PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("validates details, defaults to private, and keeps distinct slugs stable across renames", async () => {
    const owner = await account();
    const first = await createCollection(db, owner, {
      name: "  Favourites  ",
      description: "  Mixed media  ",
    });
    const second = await createCollection(db, owner, { name: "Favourites" });
    expect(first).toMatchObject({
      name: "Favourites",
      description: "Mixed media",
      visibility: "PRIVATE",
      ownerId: owner.user.id,
      coverObjectKey: null,
    });
    expect(second.slug).not.toBe(first.slug);
    expect(
      await updateCollection(db, owner, {
        id: first.id,
        name: "  New name  ",
        description: null,
      }),
    ).toMatchObject({ name: "New name", description: null, slug: first.slug });
    for (const input of [
      { name: "  " },
      { name: "x".repeat(101) },
      { name: "Valid", description: "x".repeat(2001) },
      { name: "Valid", ownerId: randomUUID() },
    ]) {
      await expect(createCollection(db, owner, input)).rejects.toMatchObject({
        name: "ZodError",
      });
    }
    await expect(
      updateCollection(db, owner, { id: first.id }),
    ).rejects.toMatchObject({ name: "ZodError" });
    expect(
      await db.libraryEntry.count({ where: { userId: owner.user.id } }),
    ).toBe(0);
  });

  it("enforces direct visibility and paginates only the authenticated owner's collections", async () => {
    const owner = await account();
    const other = await account();
    const privateList = await createCollection(db, owner, { name: "Private" });
    const unlisted = await createCollection(db, owner, {
      name: "Unlisted",
      visibility: "UNLISTED",
    });
    const publicList = await createCollection(db, owner, {
      name: "Public",
      visibility: "PUBLIC",
    });
    expect(await getCollection(db, { slug: privateList.slug })).toBeNull();
    expect(await getCollection(db, { id: privateList.id }, other)).toBeNull();
    expect(await getCollection(db, { id: privateList.id }, owner)).toEqual(
      privateList,
    );
    expect(await getCollection(db, { slug: unlisted.slug })).toEqual(unlisted);
    expect(await getCollection(db, { id: publicList.id })).toEqual(publicList);

    const first = await listOwnCollections(db, owner, { pageSize: 2 });
    const second = await listOwnCollections(db, owner, {
      page: 2,
      pageSize: 2,
    });
    expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(1);
    expect(
      [...first.items, ...second.items].map(({ id }) => id).sort(),
    ).toEqual([privateList.id, unlisted.id, publicList.id].sort());
    expect(await listOwnCollections(db, other)).toMatchObject({
      total: 0,
      items: [],
    });

    await updateCollection(db, owner, {
      id: publicList.id,
      visibility: "PRIVATE",
    });
    expect(await getCollection(db, { slug: publicList.slug })).toBeNull();
    await db.user.update({
      where: { id: owner.user.id },
      data: { status: "SUSPENDED" },
    });
    expect(await getCollection(db, { slug: unlisted.slug })).toBeNull();
    expect(await getCollection(db, { id: privateList.id }, owner)).toBeNull();
  });

  it("requires verified eligible owners for writes and hides soft-deleted rows", async () => {
    const owner = await account();
    const other = await account();
    const unverified = await account(false);
    const { id, slug } = await createCollection(db, owner, {
      name: "To remove",
      visibility: "PUBLIC",
    });
    expect(() => createCollection(db, null, { name: "Visitor" })).toThrow(
      "Authentication is required",
    );
    expect(() =>
      updateCollection(db, unverified, { id, name: "Changed" }),
    ).toThrow("Email verification is required");
    await expect(
      updateCollection(db, other, { id, name: "Changed" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(deleteCollection(db, other, id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await db.user.update({
      where: { id: other.user.id },
      data: { status: "BANNED" },
    });
    await expect(
      createCollection(db, other, { name: "Stale session" }),
    ).rejects.toThrow("This account is unavailable");

    expect(await deleteCollection(db, owner, id)).toEqual({ id });
    expect(await getCollection(db, { slug })).toBeNull();
    expect(await getCollection(db, { id }, owner)).toBeNull();
    expect(await listOwnCollections(db, owner)).toMatchObject({
      total: 0,
      items: [],
    });
    await expect(
      updateCollection(db, owner, { id, name: "Restore" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const deleted = await db.collection.findUnique({
      where: { id },
      select: { deletedAt: true },
    });
    expect(deleted?.deletedAt).toBeInstanceOf(Date);
  });

  it("enforces the collection limit across concurrent creates and frees a slot after deletion", async () => {
    const owner = await account();
    const seeded = await db.collection.createManyAndReturn({
      data: Array.from({ length: maxCollectionsPerOwner - 1 }, () => ({
        ownerId: owner.user.id,
        slug: randomUUID(),
        name: "Existing",
      })),
      select: { id: true },
    });
    const outcomes = await Promise.allSettled([
      createCollection(db, owner, { name: "Concurrent one" }),
      createCollection(db, owner, { name: "Concurrent two" }),
    ]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const failure = outcomes.find(({ status }) => status === "rejected");
    if (failure?.status !== "rejected")
      throw new Error("Expected a limit rejection.");
    expect(failure.reason).toMatchObject({ code: "LIMIT_REACHED" });
    expect((await listOwnCollections(db, owner)).total).toBe(
      maxCollectionsPerOwner,
    );
    await deleteCollection(db, owner, seeded[0]!.id);
    await createCollection(db, owner, { name: "Replacement" });
    expect((await listOwnCollections(db, owner)).total).toBe(
      maxCollectionsPerOwner,
    );
  });

  it("enforces unique titles and caps collections at 200 ordered slots in PostgreSQL", async () => {
    const owner = await account();
    const collection = await createCollection(db, owner, {
      name: "Mixed media",
    });
    const types = ["GAME", "MOVIE", "SERIES", "SERIES"] as const;
    const titles = types.map((type, index) => ({
      id: randomUUID(),
      slug: randomUUID(),
      title: "Collection fixture",
      type,
      isAnime: index === 3,
    }));
    await db.title.createMany({ data: titles });
    const collectionId = collection.id;
    await db.collectionItem.createMany({
      data: titles.slice(0, 2).map(({ id }, position) => ({
        collectionId,
        titleId: id,
        position,
      })),
    });
    await expect(
      db.collectionItem.create({
        data: { collectionId, titleId: titles[0]!.id, position: 199 },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await db.collectionItem.create({
      data: { collectionId, titleId: titles[2]!.id, position: 199 },
    });
    const extraTitle = titles[3]!.id;
    await expect(
      db.collectionItem.create({
        data: { collectionId, titleId: extraTitle, position: 0 },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      db.collectionItem.create({
        data: { collectionId, titleId: extraTitle, position: 200 },
      }),
    ).rejects.toThrow("collection_items_position_check");
    expect(await db.collectionItem.count({ where: { collectionId } })).toBe(3);
  });
});
