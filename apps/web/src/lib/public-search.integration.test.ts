import { randomUUID } from "node:crypto";
import {
  browsePublicCatalogue,
  findPublicFranchise,
  listPublicCategories,
  listPublicFranchises,
  listPublicGenres,
  readPublicHomepage,
} from "@townhawll/content/public-discovery";
import { catalogueObjectKey } from "@townhawll/storage/catalogue-key";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getCurrentSession } from "@/lib/current-user";

vi.mock("@/lib/current-user", () => ({
  getCurrentSession: vi.fn().mockResolvedValue(null),
}));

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

describe.skipIf(!enabled)("public discovery", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("paginates combined public browse filters and builds homepage sections from release dates", async () => {
    const marker = randomUUID();
    const movie = await db.title.create({
      data: {
        ...published,
        slug: `movie-${marker}`,
        title: `A ${marker}`,
        isAnime: true,
        type: "MOVIE",
        primaryReleaseDate: new Date("2033-03-01"),
        movie: {
          create: {
            originalLanguageCode: "ja",
            productionCountryCodes: ["JP"],
          },
        },
      },
    });
    const series = await db.title.create({
      data: {
        ...published,
        slug: `series-${marker}`,
        title: `B ${marker}`,
        isAnime: true,
        type: "SERIES",
        partialReleaseDate: { precision: "YEAR", year: 2033 },
        series: {
          create: { dubbedLanguageCodes: ["ja"], originCountryCodes: ["JP"] },
        },
      },
    });
    const game = await db.title.create({
      data: {
        ...published,
        slug: `game-${marker}`,
        title: `C ${marker}`,
        type: "GAME",
        primaryReleaseDate: new Date("2033-04-01"),
        game: { create: {} },
        gamePlatforms: {
          create: {
            platform: { create: { name: "Test platform", slug: marker } },
          },
        },
      },
    });
    await db.title.create({
      data: {
        ...published,
        deletedAt: new Date(),
        type: "MOVIE",
        slug: `deleted-${marker}`,
        title: `D ${marker}`,
        movie: {
          create: {
            originalLanguageCode: "ja",
            productionCountryCodes: ["JP"],
          },
        },
      },
    });
    const filter = {
      query: marker,
      language: "ja",
      country: "jp",
      isAnime: true,
      year: 2033,
      pageSize: 1,
    } as const;
    expect(await browsePublicCatalogue(db, filter)).toMatchObject({
      total: 2,
      page: 1,
      items: [{ id: movie.id }],
    });
    expect(
      await browsePublicCatalogue(db, { ...filter, page: 2 }),
    ).toMatchObject({ total: 2, items: [{ id: series.id }] });
    expect(
      await browsePublicCatalogue(db, { ...filter, page: 3 }),
    ).toMatchObject({ total: 2, items: [] });
    expect(
      await browsePublicCatalogue(db, {
        query: marker,
        sort: "release-desc",
        pageSize: 1,
      }),
    ).toMatchObject({ total: 3, items: [{ id: game.id }] });
    expect(
      await browsePublicCatalogue(db, { platformSlug: marker }),
    ).toMatchObject({ total: 1, items: [{ id: game.id }] });
    const { recentlyReleased, comingSoon, discoverMore, hyped } =
      await readPublicHomepage(
        db,
        { limit: 24 },
        new Date("2033-03-15T12:00:00Z"),
      );
    expect(recentlyReleased).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: movie.id })]),
    );
    expect(comingSoon).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: game.id })]),
    );
    expect(discoverMore).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: series.id })]),
    );
    expect(hyped).toEqual([]);
    const games = await readPublicHomepage(
      db,
      { focus: "games" },
      new Date("2033-03-15"),
    );
    expect(
      [
        ...games.recentlyReleased,
        ...games.comingSoon,
        ...games.discoverMore,
      ].every(({ kind }) => kind === "GAME"),
    ).toBe(true);
  });

  it("groups distinct category identities and uses public membership for directory counts and artwork", async () => {
    const marker = randomUUID();
    const genre = await db.genre.create({
      data: {
        name: `Test genre ${marker}`,
        slug: marker,
        status: "ACTIVE",
        mediaTypes: ["MOVIE", "SERIES"],
      },
    });
    const theme = await db.keyword.create({
      data: {
        name: `Survival ${marker}`,
        slug: marker,
        status: "ACTIVE",
        type: "KEYWORD",
        group: "THEME",
        mediaTypes: ["MOVIE"],
      },
    });
    const tag = await db.keyword.create({
      data: {
        name: theme.name,
        slug: marker,
        status: "ACTIVE",
        type: "TAG",
        mediaTypes: ["MOVIE"],
      },
    });
    const keyword = await db.keyword.create({
      data: {
        name: `2D ${marker}`,
        slug: `numeric-${marker}`,
        status: "ACTIVE",
        type: "KEYWORD",
        group: "GAME_GAMEPLAY",
        mediaTypes: ["GAME"],
      },
    });
    const franchise = await db.franchise.create({
      data: { name: `Test franchise ${marker}` },
    });
    const draftOnly = await db.franchise.create({
      data: { name: `Draft franchise ${marker}` },
    });
    const movie = await db.title.create({
      data: {
        ...published,
        type: "MOVIE",
        title: `Movie ${marker}`,
        slug: `movie-${marker}`,
        movie: { create: {} },
        genres: { create: { genreId: genre.id } },
        keywords: { create: [{ keywordId: theme.id }, { keywordId: tag.id }] },
        franchises: { create: { franchiseId: franchise.id } },
      },
    });
    await db.title.create({
      data: {
        ...published,
        type: "GAME",
        title: `Game ${marker}`,
        slug: `game-${marker}`,
        game: { create: {} },
        keywords: { create: { keywordId: keyword.id } },
        franchises: { create: { franchiseId: franchise.id } },
      },
    });
    await db.title.create({
      data: {
        type: "SERIES",
        title: `Draft ${marker}`,
        slug: `draft-${marker}`,
        genres: { create: { genreId: genre.id } },
        franchises: {
          create: [
            { franchiseId: franchise.id },
            { franchiseId: draftOnly.id },
          ],
        },
      },
    });

    expect(
      await listPublicGenres(db, { query: marker, kind: "MOVIE" }),
    ).toMatchObject([{ id: genre.id, titleCount: 1 }]);
    expect(
      await listPublicGenres(db, { query: marker, kind: "SERIES" }),
    ).toEqual([]);
    expect(
      await browsePublicCatalogue(db, { genreId: genre.id }),
    ).toMatchObject({ total: 1, items: [{ id: movie.id }] });
    const categories = await listPublicCategories(db, { query: marker });
    expect(categories.map(({ letter }) => letter)).toEqual(["#", "S"]);
    expect(categories[1]?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: theme.id,
          name: theme.name,
          type: "THEME",
          titleCount: 1,
        }),
        expect.objectContaining({
          id: tag.id,
          name: theme.name,
          type: "TAG",
          titleCount: 1,
        }),
      ]),
    );
    expect(
      await listPublicCategories(db, {
        query: marker,
        categoryType: "THEME",
        kind: "MOVIE",
      }),
    ).toMatchObject([{ items: [{ id: theme.id }] }]);
    expect(
      await listPublicCategories(db, { query: marker, categoryType: "TAG" }),
    ).toMatchObject([{ items: [{ id: tag.id }] }]);
    expect(
      await listPublicCategories(db, {
        query: marker,
        categoryType: "KEYWORD",
        kind: "GAME",
      }),
    ).toMatchObject([{ items: [{ id: keyword.id }] }]);
    expect(
      await browsePublicCatalogue(db, { categoryId: tag.id }),
    ).toMatchObject({ total: 1, items: [{ id: movie.id }] });

    const asset = await db.mediaAsset.create({
      data: { titleId: movie.id, purpose: "HERO_ART", sourceType: "BACKDROP" },
    });
    const version = await db.mediaAssetVersion.create({
      data: {
        mediaAssetId: asset.id,
        status: "READY",
        activatedAt: new Date(),
        processingProfile: "hero",
        processingVersion: "v1",
      },
    });
    const objectKey = catalogueObjectKey(
      {
        ownerType: "TITLE",
        ownerId: movie.id,
        mediaAssetId: asset.id,
        mediaAssetVersionId: version.id,
      },
      "OPTIMIZED",
      "webp",
    );
    await db.mediaVariant.create({
      data: {
        versionId: version.id,
        type: "OPTIMIZED",
        objectKey,
        width: 1280,
        height: 720,
        byteSize: 100n,
        mimeType: "image/webp",
        contentHash: "a".repeat(64),
      },
    });
    await db.mediaAsset.update({
      where: { id: asset.id },
      data: { currentVersionId: version.id },
    });
    vi.stubEnv("STORAGE_DRIVER", "r2");
    vi.stubEnv("R2_ACCOUNT_ID", "0".repeat(32));
    vi.stubEnv("R2_ACCESS_KEY_ID", "fixture");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "fixture");
    vi.stubEnv("R2_BUCKET_NAME", "catalogue-test");
    vi.stubEnv("R2_PUBLIC_URL", "https://media.example.test");
    try {
      expect(await listPublicFranchises(db, { query: marker })).toEqual([
        {
          id: franchise.id,
          name: franchise.name,
          type: franchise.type,
          titleCount: 2,
          kinds: ["GAME", "MOVIE"],
          artworkUrl: `https://media.example.test/${objectKey}`,
        },
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(
      await listPublicFranchises(db, { query: marker, kind: "GAME" }),
    ).toMatchObject([
      { id: franchise.id, titleCount: 1, kinds: ["GAME"], artworkUrl: null },
    ]);
    expect(
      await findPublicFranchise(db, franchise.id, { pageSize: 1 }),
    ).toMatchObject({
      titleCount: 2,
      titles: { total: 2, items: [{ kind: "GAME" }] },
    });
    expect(await findPublicFranchise(db, draftOnly.id)).toBeNull();
  });

  it("searches aliases, credited people and public profiles without matching private records or wildcards", async () => {
    const { searchPublic, runPublicSearchBundle } =
      await import("./public-search.ts");
    const marker = randomUUID();
    const movie = await db.title.create({
      data: {
        ...published,
        type: "MOVIE",
        title: "C5 alias owner",
        slug: `movie-${marker}`,
        movie: { create: {} },
        aliases: { create: { name: `${marker}_%`, normalizedKey: marker } },
        credits: {
          create: {
            type: "CAST",
            person: { create: { name: `Actor ${marker}` } },
          },
        },
      },
    });
    await db.title.create({
      data: {
        type: "MOVIE",
        title: `Draft ${marker}`,
        slug: `draft-${marker}`,
        credits: {
          create: {
            type: "CAST",
            person: { create: { name: `Draft actor ${marker}` } },
          },
        },
      },
    });
    for (const [status, onboarded] of [
      ["ACTIVE", true],
      ["RESTRICTED", true],
      ["SUSPENDED", true],
      ["ACTIVE", false],
    ] as const) {
      const key = randomUUID();
      await db.user.create({
        data: {
          email: `${key}@example.test`,
          status,
          profile: {
            create: {
              username: `c5_${key.slice(0, 12).replace("-", "")}`,
              displayName: `${status} ${marker}`,
              onboardingCompletedAt: onboarded ? new Date() : null,
            },
          },
        },
      });
    }
    const result = await searchPublic({ query: marker.toUpperCase() });
    expect(result.titles).toMatchObject([{ id: movie.id }]);
    expect(result.people).toMatchObject([
      { name: `Actor ${marker}`, imageUrl: null },
    ]);
    const { findPublicPersonDetail } =
      await import("@townhawll/content/public-catalogue");
    const [credit] = result.people;
    if (!credit) throw new Error("Expected a credited person.");
    expect(
      (await runPublicSearchBundle(marker, "people")).people,
    ).toMatchObject([{ id: credit.id, href: `/people/${credit.id}` }]);
    expect(await findPublicPersonDetail(db, credit.id)).toMatchObject({
      name: `Actor ${marker}`,
      titles: [{ title: { id: movie.id } }],
    });
    expect(result.users.map(({ displayName }) => displayName).sort()).toEqual([
      `ACTIVE ${marker}`,
      `RESTRICTED ${marker}`,
    ]);
    expect(result.users[0]).not.toHaveProperty("email");
    expect((await searchPublic({ query: `${marker}_%` })).titles).toMatchObject(
      [{ id: movie.id }],
    );
    expect(await searchPublic({ query: "%_%" })).toEqual({
      titles: [],
      people: [],
      users: [],
      collections: [],
    });
    expect(await searchPublic({ query: "  " })).toEqual({
      titles: [],
      people: [],
      users: [],
      collections: [],
    });
  });

  it("returns public collections in global search and removes them after visibility changes or deletion", async () => {
    const { runPublicSearchBundle } = await import("./public-search.ts");
    const { GET } = await import("../app/api/search/route.ts");
    const marker = randomUUID().slice(0, 12);
    const username = `search_${randomUUID().slice(0, 8)}`;
    const owner = await db.user.create({
      data: {
        email: `${username}@example.test`,
        emailVerified: new Date(),
        profile: {
          create: {
            username,
            displayName: "Collection curator",
            onboardingCompletedAt: new Date(),
          },
        },
      },
    });
    const viewer = await db.user.create({
      data: {
        email: `block_search_${marker}@example.test`,
        emailVerified: new Date(),
      },
    });
    try {
      const pub = await db.collection.create({
        data: {
          ownerId: owner.id,
          slug: randomUUID(),
          name: "Searchable list",
          description: `Public ${marker}_%`,
          visibility: "PUBLIC",
        },
      });
      for (const visibility of ["PRIVATE", "UNLISTED", "PUBLIC"] as const) {
        await db.collection.create({
          data: {
            ownerId: owner.id,
            slug: randomUUID(),
            name: `${visibility} ${marker}`,
            visibility,
            ...(visibility === "PUBLIC" && { deletedAt: new Date() }),
          },
        });
      }
      const listed = {
        id: pub.id,
        slug: pub.slug,
        name: pub.name,
        description: pub.description,
        creatorUsername: username,
        creatorName: "Collection curator",
        coverUrl: null,
        itemCount: 0,
        likeCount: 0,
      };
      expect(
        (await runPublicSearchBundle(`${marker.toUpperCase()}_%`, "all"))
          .collections,
      ).toMatchObject([listed]);
      const request = new Request(
        `http://localhost/api/search?q=${marker}&type=collections`,
      );
      const result = await GET(request);
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({
        collections: [listed],
        titles: [],
        users: [],
        people: [],
      });
      await db.userBlock.create({
        data: { blockerId: owner.id, blockedId: viewer.id },
      });
      vi.mocked(getCurrentSession).mockResolvedValueOnce({
        user: {
          id: viewer.id,
          status: viewer.status,
          emailVerified: viewer.emailVerified,
          username: null,
        },
        expires: "2099-01-01T00:00:00Z",
      });
      const blockedResult = await GET(request);
      expect(blockedResult.status).toBe(200);
      expect(blockedResult.headers.get("cache-control")).toBe(
        "private, no-store",
      );
      expect(await blockedResult.json()).toMatchObject({ collections: [] });
      await db.collection.update({
        where: { id: pub.id },
        data: { visibility: "UNLISTED" },
      });
      expect((await runPublicSearchBundle(marker, "all")).collections).toEqual(
        [],
      );
      await db.collection.update({
        where: { id: pub.id },
        data: { visibility: "PUBLIC", deletedAt: new Date() },
      });
      expect(
        (await runPublicSearchBundle(marker, "collections")).collections,
      ).toEqual([]);
    } finally {
      await db.user.deleteMany({
        where: { id: { in: [owner.id, viewer.id] } },
      });
    }
  });
  it("identifies only published editorial collections as official in global search", async () => {
    const { runPublicSearchBundle } = await import("./public-search.ts");
    const marker = randomUUID().slice(0, 12);
    const published = await db.collection.create({
      data: {
        slug: randomUUID(),
        source: "EDITORIAL",
        name: marker,
        publishedAt: new Date(),
      },
    });
    const draft = await db.collection.create({
      data: { slug: randomUUID(), source: "EDITORIAL", name: marker },
    });
    try {
      expect(
        (await runPublicSearchBundle(marker, "all")).collections,
      ).toMatchObject([
        {
          id: published.id,
          creatorName: "TownHawll · Official",
          coverUrl: null,
        },
      ]);
      await db.collection.update({
        where: { id: published.id },
        data: { publishedAt: null },
      });
      expect(
        (await runPublicSearchBundle(marker, "collections")).collections,
      ).toEqual([]);
    } finally {
      await db.collection.deleteMany({
        where: { id: { in: [published.id, draft.id] } },
      });
    }
  });
});
