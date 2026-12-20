import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { dispatchCoverMedia } from "@townhawll/db/cover-media";
import {
  dispatchCatalogueMedia,
  reserveSelectedArtwork,
} from "./catalogue-media.ts";
import { scheduleMediaDispatch } from "./media-dispatch.ts";
import { replaceCatalogueArtworkFromUrl } from "./editorial/media.ts";
import { staffFixture } from "./fixtures.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Use a disposable local PostgreSQL test database.");
}

describe.skipIf(!enabled)("immediate media outbox dispatch", () => {
  let db: typeof import("@townhawll/db").db;
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
  });
  afterAll(async () => {
    await db?.$disconnect();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function artwork(count: number) {
    return db.$transaction(async (tx) => {
      const ids: string[] = [];
      for (let index = 0; index < count; index++) {
        const title = await tx.title.create({
          data: {
            title: "Dispatch fixture",
            slug: randomUUID(),
            type: "MOVIE",
          },
          select: { id: true },
        });
        const result = await reserveSelectedArtwork(tx, {
          titleId: title.id,
          purpose: "POSTER",
          sourceType: "POSTER",
          providerSourceUrl: "https://image.tmdb.org/t/p/original/test.jpg",
        });
        if (result?.outcome !== "QUEUED")
          throw new Error("Expected fixture reservation.");
        ids.push(result.operationId);
      }
      return ids;
    });
  }

  function configure() {
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a".repeat(32));
    vi.stubEnv("CLOUDFLARE_QUEUES_API_TOKEN", "fixture-queue-token-not-real");
    vi.stubEnv("AI_ENRICHMENT_QUEUE_ID", "b".repeat(32));
    vi.stubEnv("CATALOGUE_MEDIA_QUEUE_ID", "c".repeat(32));
    vi.stubEnv("MEDIA_PROCESSING_ENABLED", "true");
  }

  it("never registers dispatch when the artwork transaction rolls back", async () => {
    const title = await db.title.create({
      data: { title: "Rollback fixture", slug: randomUUID(), type: "MOVIE" },
      select: { id: true },
    });
    const schedule = vi.fn();
    // Audit insertion fails after media reservation because this actor does not exist.
    const staff = staffFixture(randomUUID(), ["CONTENT_EDITOR"]);
    await expect(
      replaceCatalogueArtworkFromUrl(
        db,
        staff,
        title.id,
        {
          action: "manualMedia",
          purpose: "POSTER",
          url: "https://image.tmdb.org/t/p/original/rollback.jpg",
          assetId: null,
          revision: null,
          selectionId: null,
        },
        randomUUID(),
        schedule,
      ),
    ).rejects.toMatchObject({ code: "P2003" });
    expect(schedule).not.toHaveBeenCalled();
    expect(await db.mediaAsset.count({ where: { titleId: title.id } })).toBe(0);
  });

  it("batches only the committed selections, leaving unrelated operations alone", async () => {
    const ids = await artwork(23);
    const unrelated = await artwork(1);
    configure();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(() =>
        Promise.resolve(Response.json({ success: true })),
      );
    vi.stubGlobal("fetch", fetch);
    const work: (() => Promise<void>)[] = [];
    scheduleMediaDispatch(db, ids, (callback) => work.push(callback));
    expect(fetch).not.toHaveBeenCalled();
    await work[0]!();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      await db.mediaAssetVersion.count({
        where: { id: { in: ids }, dispatchAfter: null },
      }),
    ).toBe(23);
    expect(
      await db.mediaAssetVersion.count({
        where: { id: { in: unrelated }, dispatchAfter: { not: null } },
      }),
    ).toBe(1);
    // Re-dispatching the same IDs is idempotent.
    await work[0]!();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("preserves due rows for missing configuration, pause and failed publication", async () => {
    const ids = await artwork(1);
    configure();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ success: false }));
    vi.stubGlobal("fetch", fetch);
    const tasks: (() => Promise<void>)[] = [];
    scheduleMediaDispatch(db, ids, (work) => tasks.push(work));
    vi.stubEnv("CATALOGUE_MEDIA_QUEUE_ID", "");
    await tasks[0]!();
    vi.stubEnv("CATALOGUE_MEDIA_QUEUE_ID", "c".repeat(32));
    vi.stubEnv("MEDIA_PROCESSING_ENABLED", "false");
    await tasks[0]!();
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv("MEDIA_PROCESSING_ENABLED", "true");
    await tasks[0]!();
    expect(fetch).toHaveBeenCalledOnce();
    expect(
      await db.mediaAssetVersion.count({
        where: { id: { in: ids }, dispatchAfter: { not: null } },
      }),
    ).toBe(1);
    // Simulate lease expiry and recover using the same dispatch routine.
    await db.mediaAssetVersion.updateMany({
      where: { id: { in: ids } },
      data: { dispatchAfter: new Date(0) },
    });
    const published = vi.fn(() => Promise.resolve());
    await Promise.all([
      dispatchCatalogueMedia(db, published, ids),
      dispatchCatalogueMedia(db, published, ids),
    ]);
    expect(published).toHaveBeenCalledOnce();
    expect(
      await db.mediaAssetVersion.count({
        where: { id: { in: ids }, dispatchAfter: null },
      }),
    ).toBe(1);
  });

  it("uses the cover lease and distinct message kind for collection and franchise jobs", async () => {
    const ids = [randomUUID(), randomUUID()];
    await db.coverMediaJob.createMany({
      data: [
        {
          id: ids[0]!,
          scope: "collections",
          ownerId: randomUUID(),
          state: "QUEUED",
          dispatchAfter: new Date(0),
        },
        {
          id: ids[1]!,
          scope: "franchises",
          ownerId: randomUUID(),
          state: "QUEUED",
          dispatchAfter: new Date(0),
        },
      ],
    });
    configure();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(() =>
        Promise.resolve(Response.json({ success: true })),
      );
    vi.stubGlobal("fetch", fetch);
    const tasks: (() => Promise<void>)[] = [];
    scheduleMediaDispatch(db, ids, (work) => tasks.push(work), "COVER");
    await tasks[0]!();
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const id of ids)
      expect(
        fetch.mock.calls.some(
          ([, init]) =>
            typeof init?.body === "string" &&
            init.body.includes(id) &&
            init.body.includes('"kind":"COVER"'),
        ),
      ).toBe(true);
    const native = vi.fn(() => Promise.resolve());
    expect(await dispatchCoverMedia(db, native, ids)).toEqual({
      published: 0,
      deferred: 0,
    });
    expect(native).not.toHaveBeenCalled();
  });
});
