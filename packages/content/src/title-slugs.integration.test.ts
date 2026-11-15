import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { allocateTitleSlug } from "./title-slug-repository.ts";
import { titleSlug } from "./title-slugs.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Slug tests require a disposable local *_test database.");
}
let db: typeof import("@townhawll/db").db;
describe.skipIf(!enabled)("catalogue slug PostgreSQL guarantees", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });
  it.each(["MOVIE", "SERIES"] as const)(
    "allocates concurrent same-name/year titles once each against a %s, including global collisions",
    async (secondType) => {
      const title = `Collision ${randomUUID()}`,
        ids = [randomUUID(), randomUUID()];
      const create = (id: string, type: "MOVIE" | "SERIES") =>
        db.$transaction(async (tx) => {
          const slug = await allocateTitleSlug(tx, {
            titleId: id,
            title,
            releaseYear: 2020,
          });
          return tx.title.create({ data: { id, type, title, slug } });
        });
      const rows = await Promise.all([
        create(ids[0]!, "MOVIE"),
        create(ids[1]!, secondType),
      ]);
      expect(new Set(rows.map((row) => row.slug)).size).toBe(2);
      const base = titleSlug(title, 2020)!;
      expect(rows.filter((row) => row.slug === base)).toHaveLength(1);
      const collision = rows.find((row) => row.slug !== base)!;
      expect(collision.slug).toBe(titleSlug(title, 2020, collision.id));
      for (const row of rows)
        expect(
          await db.$transaction((tx) =>
            allocateTitleSlug(tx, {
              titleId: row.id,
              title: "Changed name",
              releaseYear: 2025,
            }),
          ),
        ).toBe(row.slug);
    },
  );
  it("does not reuse hidden, archived or deleted slugs and keeps different years distinct", async () => {
    const title = `Reserved ${randomUUID()}`,
      slug = titleSlug(title, 2020)!;
    await db.title.create({
      data: {
        type: "GAME",
        title,
        slug,
        publicationStatus: "ARCHIVED",
        deletedAt: new Date(),
      },
    });
    const id = randomUUID();
    expect(
      await db.$transaction((tx) =>
        allocateTitleSlug(tx, { titleId: id, title, releaseYear: 2020 }),
      ),
    ).toBe(titleSlug(title, 2020, id));
    expect(
      await db.$transaction((tx) =>
        allocateTitleSlug(tx, {
          titleId: randomUUID(),
          title,
          releaseYear: 2021,
        }),
      ),
    ).toBe(titleSlug(title, 2021));
  });
  it("keeps legacy and new slugs immutable while allowing title/date corrections", async () => {
    const title = `Stable ${randomUUID()}`,
      slug = titleSlug(title, 2020)!;
    const row = await db.title.create({
      data: {
        type: "MOVIE",
        title,
        slug,
        primaryReleaseDate: new Date("2020-01-02T00:00:00Z"),
      },
    });
    await db.title.update({
      where: { id: row.id },
      data: {
        title: "Corrected name",
        primaryReleaseDate: new Date("2021-02-03T00:00:00Z"),
      },
    });
    expect(
      (await db.title.findUniqueOrThrow({ where: { id: row.id } })).slug,
    ).toBe(slug);
    await expect(
      db.title.update({
        where: { id: row.id },
        data: { slug: "changed-2021" },
      }),
    ).rejects.toThrow(/cannot change after creation/);
    const legacy = await db.title.create({
      data: {
        type: "GAME",
        title: "Legacy title",
        slug: `legacy-${randomUUID()}`,
      },
    });
    expect(
      await db.$transaction((tx) =>
        allocateTitleSlug(tx, {
          titleId: legacy.id,
          title: "New",
          releaseYear: null,
        }),
      ),
    ).toBe(legacy.slug);
    await expect(
      db.title.update({ where: { id: legacy.id }, data: { slug: "new-2020" } }),
    ).rejects.toThrow(/cannot change after creation/);
  });
});
