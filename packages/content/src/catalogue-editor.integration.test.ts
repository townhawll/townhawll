import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PermissionRequiredError } from "@townhawll/auth/permissions";
import { catalogueObjectKey } from "@townhawll/storage/catalogue-r2";
import * as catalogueLibrary from "./catalogue-library.ts";
import {
  countCatalogueTitlesByStatus,
  listCatalogueTitles,
  parseCatalogueFilters,
} from "./catalogue-library.ts";
import {
  findPublishedCatalogueTitle,
  mutateCatalogueTitle,
  readCatalogueEditor,
  searchCatalogueEntities,
} from "./catalogue-editor.ts";
import { executeCatalogueMediaAction } from "./catalogue-editor-media.ts";
import { staffFixture } from "./fixtures.ts";
import { checkCatalogueDuplicates } from "./repository.ts";
import {
  findPublicCatalogueCard,
  findPublicTitleDetail,
  listPublicCatalogueCards,
} from "./public-catalogue.ts";
import { handoff } from "./editorial/fixtures.ts";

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
const requestId = () => randomUUID();
const source = "https://image.tmdb.org/t/p/original/editor-fixture.jpg";

async function fixture() {
  const marker = randomUUID();
  const user = await db.user.create({
    data: { email: `editor-${marker}@example.test`, emailVerified: new Date() },
  });
  const staff = staffFixture(user.id, ["ADMIN"]);
  const reader = staffFixture(user.id, ["MODERATOR"]);
  const title = await db.title.create({
    data: {
      title: `Catalogue fixture ${marker}`,
      slug: `fixture-${marker}-2001`,
      type: "MOVIE",
      overview: "An old film with a catalogue entry.",
      primaryReleaseDate: new Date("2001-08-09"),
      reviewStatus: "APPROVED",
      movie: { create: { runtimeMinutes: 95 } },
      aliases: { create: { name: `Alias ${marker}`, normalizedKey: marker } },
      providerMappings: {
        create: { provider: "TMDB", providerId: `movie:${marker}` },
      },
    },
  });
  return { title, staff, reader, marker };
}

async function poster(titleId: string) {
  const asset = await db.mediaAsset.create({
    data: {
      titleId,
      purpose: "POSTER",
      sourceType: "POSTER",
      provider: "TMDB",
      providerSourceUrl: source,
    },
  });
  const version = await db.mediaAssetVersion.create({
    data: {
      id: randomUUID(),
      mediaAssetId: asset.id,
      providerSourceUrl: source,
      processingProfile: "poster",
      processingVersion: "v1",
      status: "READY",
      activatedAt: new Date(),
    },
  });
  await db.mediaAsset.update({
    where: { id: asset.id },
    data: { currentVersionId: version.id },
  });
  return { asset, version };
}

async function variant(
  titleId: string,
  assetId: string,
  versionId: string,
  type: "CARD" | "MASTER",
) {
  await db.mediaVariant.create({
    data: {
      versionId,
      type,
      width: 320,
      height: 480,
      byteSize: BigInt(100),
      mimeType: "image/webp",
      contentHash: "a".repeat(64),
      objectKey: catalogueObjectKey(
        {
          ownerId: titleId,
          ownerType: "TITLE",
          mediaAssetId: assetId,
          mediaAssetVersionId: versionId,
        },
        type,
        "webp",
      ),
    },
  });
}

describe.skipIf(!enabled)("canonical catalogue library and editor", () => {
  it("lists only public catalogue cards and supports independent kind and anime filters", async () => {
    const marker = randomUUID();
    const slugFor = (index: number) => `c3-${marker}-${index}`;
    const visible = {
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
    } as const;
    const titles = [
      { type: "MOVIE", ...visible, primaryReleaseDate: new Date("2001-01-01") },
      { type: "SERIES", ...visible, isAnime: true },
      { type: "GAME", ...visible },
      { type: "MOVIE", ...visible, publicationStatus: "DRAFT" },
      { type: "MOVIE", ...visible, publicationStatus: "ARCHIVED" },
      { type: "MOVIE", ...visible, publicationStatus: "HIDDEN" },
      { type: "MOVIE", ...visible, reviewStatus: "NEEDS_REVIEW" },
      { type: "MOVIE", ...visible, deletedAt: new Date() },
    ] as const;
    const slugs = titles.map((_, index) => slugFor(index));
    const metadata = {
      MOVIE: { movie: { create: {} } },
      SERIES: { series: { create: {} } },
      GAME: { game: { create: {} } },
    };
    await db.$transaction(
      titles.map((title, index) =>
        db.title.create({
          data: {
            ...title,
            ...metadata[title.type],
            slug: slugFor(index),
            title: `000 C3 ${marker} ${index}`,
          },
        }),
      ),
    );

    const list = (input?: Parameters<typeof listPublicCatalogueCards>[1]) =>
      listPublicCatalogueCards(db, input).then((cards) =>
        cards.map(({ slug }) => slug),
      );
    const all = await list();
    const firstPage = await list({ pageSize: 2 });
    expect(firstPage).toEqual(all.slice(0, 2));
    expect(await list({ page: 2, pageSize: 2 })).toEqual(all.slice(2, 4));
    expect(await list({ kind: "MOVIE", isAnime: false })).toContain(slugs[0]);
    expect(await list({ kind: "GAME" })).toContain(slugs[2]);
    expect(await list({ kind: "MOVIE", isAnime: true })).not.toContain(
      slugs[0],
    );
    expect(await list({ kind: "SERIES", isAnime: true })).toContain(slugs[1]);
    expect(await list({ isAnime: false })).not.toContain(slugs[1]);
    await expect(
      findPublicCatalogueCard(db, slugFor(0)),
    ).resolves.toMatchObject({
      releaseDate: { precision: "DAY", date: "2001-01-01" },
      releaseYear: 2001,
    });
    for (const slug of slugs.slice(3)) {
      expect(all).not.toContain(slug);
      expect(await findPublicCatalogueCard(db, slug)).toBeNull();
      expect(await findPublicTitleDetail(db, slug)).toBeNull();
    }
    expect(await findPublicTitleDetail(db, "invalid/slug")).toBeNull();
    expect(await findPublicTitleDetail(db, `missing-${marker}`)).toBeNull();
    await expect(list({ pageSize: 101 })).rejects.toThrow();
  });

  it("projects canonical taxonomy, partial dates and only active public card artwork", async () => {
    const marker = randomUUID();
    const taxonomy = {
      status: "ACTIVE",
      mediaTypes: { has: "GAME" },
      requiresAnimeEvidence: false,
    } as const;
    const genre = await db.genre.findFirstOrThrow({
      where: taxonomy,
      select: { id: true, name: true, slug: true },
    });
    const keyword = await db.keyword.findFirstOrThrow({
      where: taxonomy,
      select: { id: true, name: true, slug: true, type: true },
    });
    const title = await db.title.create({
      data: {
        slug: `game-${marker}`,
        title: "C3 card fixture",
        type: "GAME",
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
        game: { create: {} },
        partialReleaseDate: { precision: "MONTH", year: 2020, month: 12 },
        genres: { create: { genreId: genre.id } },
        keywords: { create: { keywordId: keyword.id } },
        gamePlatforms: {
          create: {
            platform: { create: { name: "Test platform", slug: marker } },
          },
        },
      },
    });
    const { asset, version } = await poster(title.id);
    await variant(title.id, asset.id, version.id, "CARD");
    await expect(
      findPublicCatalogueCard(db, title.slug),
    ).resolves.toMatchObject({
      artworkUrl: null,
    });

    await variant(title.id, asset.id, version.id, "MASTER");
    const artworkUrl = vi
      .spyOn(catalogueLibrary, "catalogueArtworkUrl")
      .mockImplementation((key) =>
        key ? `https://media.example.test/${key}` : null,
      );
    try {
      const cardKey = catalogueObjectKey(
        {
          ownerType: "TITLE",
          ownerId: title.id,
          mediaAssetId: asset.id,
          mediaAssetVersionId: version.id,
        },
        "CARD",
        "webp",
      );
      expect(await findPublicCatalogueCard(db, title.slug)).toEqual({
        id: title.id,
        slug: title.slug,
        title: title.title,
        kind: "GAME",
        isAnime: false,
        releaseDate: { precision: "MONTH", year: 2020, month: 12 },
        releaseYear: 2020,
        artworkUrl: `https://media.example.test/${cardKey}`,
        genres: [{ name: genre.name, slug: genre.slug }],
        keywords: [
          { name: keyword.name, slug: keyword.slug, type: keyword.type },
        ],
        platforms: [{ name: "Test platform", slug: marker }],
      });
      expect(await findPublicTitleDetail(db, title.slug)).toMatchObject({
        artworkUrl: `https://media.example.test/${cardKey}`,
        posterUrl: `https://media.example.test/${catalogueObjectKey(
          {
            ownerType: "TITLE",
            ownerId: title.id,
            mediaAssetId: asset.id,
            mediaAssetVersionId: version.id,
          },
          "MASTER",
          "webp",
        )}`,
        genres: [{ name: genre.name, slug: genre.slug }],
        game: { platformReleases: [{ platform: { slug: marker } }] },
      });
      await db.mediaAsset.update({
        where: { id: asset.id },
        data: { visibility: "PRIVATE" },
      });
      expect(await findPublicCatalogueCard(db, title.slug)).toMatchObject({
        artworkUrl: null,
      });
      expect(await findPublicTitleDetail(db, title.slug)).toMatchObject({
        posterUrl: null,
      });
    } finally {
      artworkUrl.mockRestore();
    }
  });

  it("reads public title details with type-specific metadata and only public relationships", async () => {
    const marker = randomUUID();
    const visible = {
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
    } as const;
    const movie = await db.title.create({
      data: {
        ...visible,
        slug: `movie-${marker}`,
        title: "Public movie",
        type: "MOVIE",
        originalTitle: "Original title",
        overview: "Canonical overview",
        movie: { create: { runtimeMinutes: 95, originalLanguageCode: "ja" } },
        credits: {
          create: {
            type: "CREW",
            job: "Director",
            person: {
              create: { name: "Test director", biography: "Unused biography" },
            },
          },
        },
        companies: {
          create: {
            role: "PRODUCTION_COMPANY",
            company: { create: { name: "Test studio" } },
          },
        },
        franchises: {
          create: { franchise: { create: { name: "Test franchise" } } },
        },
        videos: {
          create: [
            {
              type: "TRAILER",
              platform: "YouTube",
              externalKey: "abcdefghijk",
              selected: true,
              isPrimary: true,
            },
            {
              type: "TRAILER",
              platform: "YouTube",
              externalKey: "lmnopqrstuv",
            },
          ],
        },
      },
    });
    const series = await db.title.create({
      data: {
        ...visible,
        slug: `series-${marker}`,
        title: "Anime series",
        type: "SERIES",
        isAnime: true,
        series: { create: { status: "ENDED", numberOfSeasons: 2 } },
        seasons: {
          create: [
            { seasonNumber: 2 },
            {
              seasonNumber: 1,
              airDate: new Date("2021-03-04"),
              episodeCount: 12,
            },
          ],
        },
      },
    });
    const game = await db.title.create({
      data: {
        ...visible,
        slug: `game-detail-${marker}`,
        title: "Public game",
        type: "GAME",
        game: { create: { releaseStatus: "RELEASED", modes: ["CO_OP"] } },
        completionTime: { create: { mainStoryMinutes: 240 } },
        requirements: {
          create: { platform: "WINDOWS", tier: "MINIMUM", ramMb: 8192 },
        },
      },
    });
    const draft = await db.title.create({
      data: { slug: `draft-${marker}`, title: "Private draft", type: "MOVIE" },
    });
    const hero = await db.mediaAsset.create({
      data: { titleId: movie.id, purpose: "HERO_ART", sourceType: "BACKDROP" },
    });
    const heroVersion = await db.mediaAssetVersion.create({
      data: {
        mediaAssetId: hero.id,
        processingProfile: "hero",
        processingVersion: "v1",
        status: "READY",
        activatedAt: new Date(),
      },
    });
    const heroKey = catalogueObjectKey(
      {
        ownerType: "TITLE",
        ownerId: movie.id,
        mediaAssetId: hero.id,
        mediaAssetVersionId: heroVersion.id,
      },
      "OPTIMIZED",
      "webp",
    );
    await db.mediaVariant.create({
      data: {
        versionId: heroVersion.id,
        type: "OPTIMIZED",
        objectKey: heroKey,
        width: 1280,
        height: 720,
        byteSize: 100n,
        mimeType: "image/webp",
        contentHash: "a".repeat(64),
      },
    });
    await db.mediaAsset.update({
      where: { id: hero.id },
      data: { currentVersionId: heroVersion.id },
    });
    await db.titleRelation.createMany({
      data: [
        {
          sourceTitleId: movie.id,
          targetTitleId: series.id,
          type: "ADAPTATION",
        },
        { sourceTitleId: game.id, targetTitleId: movie.id, type: "RELATED" },
        { sourceTitleId: movie.id, targetTitleId: draft.id, type: "RELATED" },
        {
          sourceTitleId: draft.id,
          targetTitleId: movie.id,
          type: "ADAPTATION",
        },
      ],
    });

    const artworkUrl = vi
      .spyOn(catalogueLibrary, "catalogueArtworkUrl")
      .mockImplementation((key) =>
        key ? `https://media.example.test/${key}` : null,
      );
    const detail = await findPublicTitleDetail(db, movie.slug, "MOVIE").finally(
      () => artworkUrl.mockRestore(),
    );
    expect(detail).toMatchObject({
      kind: "MOVIE",
      originalTitle: movie.originalTitle,
      overview: movie.overview,
      artworkUrl: null,
      posterUrl: null,
      backdropUrl: `https://media.example.test/${heroKey}`,
      movie: { runtimeMinutes: 95, originalLanguageCode: "ja" },
      series: null,
      game: null,
      credits: [
        {
          type: "CREW",
          job: "Director",
          person: { name: "Test director", imageUrl: null },
        },
      ],
      companies: [{ name: "Test studio", role: "PRODUCTION_COMPANY" }],
      franchises: [{ name: "Test franchise" }],
      hasTrailer: true,
      videos: [{ isPrimary: true }],
      relationships: [
        {
          direction: "OUTGOING",
          type: "ADAPTATION",
          title: { slug: series.slug, isAnime: true },
        },
        {
          direction: "INCOMING",
          type: "RELATED",
          title: { slug: game.slug, kind: "GAME" },
        },
      ],
    });
    expect(detail?.videos[0]?.embedUrl).toContain(
      "youtube-nocookie.com/embed/abcdefghijk",
    );
    expect(detail?.credits[0]?.person).not.toHaveProperty("biography");
    expect(await findPublicTitleDetail(db, movie.slug, "GAME")).toBeNull();
    expect(
      await findPublicTitleDetail(db, series.slug, "SERIES"),
    ).toMatchObject({
      kind: "SERIES",
      isAnime: true,
      series: {
        status: "ENDED",
        numberOfSeasons: 2,
        seasons: [
          {
            seasonNumber: 1,
            airDate: "2021-03-04",
            episodeCount: 12,
            posterUrl: null,
          },
          { seasonNumber: 2, airDate: null, posterUrl: null },
        ],
      },
    });
    expect(await findPublicTitleDetail(db, game.slug, "GAME")).toMatchObject({
      kind: "GAME",
      game: {
        releaseStatus: "RELEASED",
        modes: ["CO_OP"],
        completionTime: { mainStoryMinutes: 240 },
        requirements: [{ platform: "WINDOWS", tier: "MINIMUM", ramMb: 8192 }],
      },
    });
  });

  it("edits a shared biography only for authorized staff and detects edits from another title", async () => {
    const { title, staff } = await fixture();
    const { title: other } = await fixture();
    const editor = staffFixture(staff.userId, ["CONTENT_EDITOR"]);
    const person = await db.person.create({
      data: { name: "Shared person", biography: "Original biography." },
    });
    await db.credit.createMany({
      data: [title.id, other.id].map((titleId) => ({
        type: "CAST",
        titleId,
        personId: person.id,
      })),
    });
    const snapshot = await readCatalogueEditor(db, staff, title.id);
    expect(snapshot.people).toMatchObject([
      { id: person.id, biography: "Original biography." },
    ]);
    const change = (revision: string, personId = person.id) => ({
      action: "save",
      revision,
      changes: {
        personBiographies: [
          {
            personId,
            revision: person.updatedAt.toISOString(),
            biography: "Updated shared biography.",
          },
        ],
      },
    });
    await expect(
      mutateCatalogueTitle(
        db,
        editor,
        title.id,
        change(snapshot.revision),
        requestId(),
      ),
    ).rejects.toBeInstanceOf(PermissionRequiredError);
    const outsider = await db.person.create({
      data: { name: "Unrelated person" },
    });
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        title.id,
        change(snapshot.revision, outsider.id),
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_EDIT" });
    const saved = await mutateCatalogueTitle(
      db,
      staff,
      title.id,
      change(snapshot.revision),
      requestId(),
    );
    expect(saved.people[0]?.biography).toBe("Updated shared biography.");
    expect(
      (await readCatalogueEditor(db, staff, other.id)).people[0]?.biography,
    ).toBe("Updated shared biography.");
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        other.id,
        change(other.updatedAt.toISOString()),
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "STALE" });
    const audit = await db.adminAuditEvent.findFirstOrThrow({
      where: {
        action: "catalogue.person.biography_edited",
        targetId: person.id,
      },
    });
    expect(audit.changes).toEqual({ catalogueFields: ["biography"] });
  });

  it("adds a manual typed franchise without detaching existing groups and rejects a normalized duplicate", async () => {
    const { title, staff, reader, marker } = await fixture();
    const linked = await db.franchise.create({
      data: { name: `Existing franchise ${marker}`, type: "SERIES" },
    });
    await db.titleFranchise.create({
      data: { titleId: title.id, franchiseId: linked.id },
    });
    const name = `Manual universe ${marker}`;
    const mutation = {
      action: "save",
      revision: title.updatedAt.toISOString(),
      changes: {
        franchises: [linked.id],
        manualFranchises: [{ name, type: "SHARED_UNIVERSE" }],
      },
    };
    await expect(
      searchCatalogueEntities(db, staff, title.id, "franchise", name),
    ).resolves.toEqual([]);
    await expect(
      mutateCatalogueTitle(db, reader, title.id, mutation, requestId()),
    ).rejects.toBeInstanceOf(PermissionRequiredError);
    const saved = await mutateCatalogueTitle(
      db,
      staff,
      title.id,
      mutation,
      requestId(),
    );
    const created = saved.franchises.find((row) => row.name === name);
    expect(created).toMatchObject({ name, type: "SHARED_UNIVERSE" });
    expect(saved.franchises).toHaveLength(2);
    const duplicate = `MANUAL-UNIVERSE ${marker}`;
    expect(
      await searchCatalogueEntities(
        db,
        staff,
        title.id,
        "franchise",
        duplicate,
      ),
    ).toMatchObject([{ id: created?.id }]);
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        title.id,
        {
          action: "save",
          revision: saved.revision,
          changes: {
            manualFranchises: [{ name: duplicate, type: "FRANCHISE" }],
          },
        },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_EDIT" });
    expect(
      (await readCatalogueEditor(db, staff, title.id)).franchises,
    ).toHaveLength(2);
    expect(
      await db.franchiseProviderMapping.count({
        where: { franchiseId: created!.id },
      }),
    ).toBe(0);
  });

  it("deletes and restores with restricted permissions, revision checks and preserved title data", async () => {
    const { title, staff, marker } = await fixture();
    const providerId = String(randomInt(1_000_000, 2_000_000_000));
    await db.titleProviderMapping.update({
      where: {
        provider_providerId: {
          provider: "TMDB",
          providerId: `movie:${marker}`,
        },
      },
      data: { providerId: `movie:${providerId}` },
    });
    const editor = staffFixture(staff.userId, ["CONTENT_EDITOR"]);
    const { asset, version } = await poster(title.id);
    await variant(title.id, asset.id, version.id, "CARD");
    await variant(title.id, asset.id, version.id, "MASTER");
    const published = await mutateCatalogueTitle(
      db,
      staff,
      title.id,
      {
        action: "publish",
        revision: title.updatedAt.toISOString(),
        confirmed: true,
      },
      requestId(),
    );
    const person = await db.person.create({
      data: { name: "Shared portrait fixture" },
    });
    const credit = await db.credit.create({
      data: { titleId: title.id, personId: person.id, type: "CAST" },
    });
    const portrait = await db.mediaAsset.create({
      data: {
        personId: person.id,
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
      },
    });
    const sharedJob = await db.mediaAssetVersion.create({
      data: {
        id: randomUUID(),
        mediaAssetId: portrait.id,
        processingProfile: "portrait",
        processingVersion: "v1",
        dispatchAfter: new Date(),
        selectionRevision: 0,
      },
    });
    const ownedJob = await db.mediaAssetVersion.create({
      data: {
        id: randomUUID(),
        mediaAssetId: asset.id,
        processingProfile: "poster",
        processingVersion: "v1",
        dispatchAfter: new Date(),
        selectionRevision: 0,
        providerSourceUrl: source,
      },
    });
    const mutation = {
      action: "delete",
      revision: published.revision,
      confirmed: true,
    };
    await expect(
      mutateCatalogueTitle(db, editor, title.id, mutation, requestId()),
    ).rejects.toBeInstanceOf(PermissionRequiredError);
    await db.mediaAssetVersion.update({
      where: { id: ownedJob.id },
      data: {
        status: "PROCESSING",
        claimToken: randomUUID(),
        claimExpiresAt: new Date(Date.now() + 60000),
      },
    });
    await expect(
      mutateCatalogueTitle(db, staff, title.id, mutation, requestId()),
    ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    expect(await findPublishedCatalogueTitle(db, title.slug)).not.toBeNull();
    await db.mediaAssetVersion.update({
      where: { id: ownedJob.id },
      data: { status: "PENDING", claimToken: null, claimExpiresAt: null },
    });
    const results = await Promise.allSettled(
      [0, 1].map(() =>
        mutateCatalogueTitle(db, staff, title.id, mutation, requestId()),
      ),
    );
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { code: "STALE" },
    });
    expect(await findPublishedCatalogueTitle(db, title.slug)).toBeNull();
    expect(
      (await listCatalogueTitles(db, staff, { q: title.title })).titles,
    ).toEqual([]);
    expect(
      (
        await listCatalogueTitles(db, staff, {
          q: title.title,
          visibility: "deleted",
        })
      ).titles[0]?.id,
    ).toBe(title.id);
    await expect(
      readCatalogueEditor(db, staff, title.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const raw = await db.title.findUniqueOrThrow({ where: { id: title.id } });
    expect(raw.deletedAt).not.toBeNull();
    expect(raw.publicationStatus).toBe("DRAFT");
    const candidate = handoff("MOVIE", providerId).candidate;
    expect(
      (
        await checkCatalogueDuplicates(db, {
          canonical: { title: title.title, type: "MOVIE" },
          candidate,
        })
      ).exact,
    ).toMatchObject([{ titleId: title.id, deleted: true }]);
    expect(
      await db.credit.findUnique({ where: { id: credit.id } }),
    ).not.toBeNull();
    expect(
      await db.mediaAsset.findUnique({ where: { id: asset.id } }),
    ).toMatchObject({ currentVersionId: version.id });
    expect(
      await db.mediaVariant.count({ where: { versionId: version.id } }),
    ).toBe(2);
    expect(
      await db.mediaAssetVersion.findUnique({ where: { id: ownedJob.id } }),
    ).toMatchObject({
      status: "FAILED",
      cleanupBlocked: true,
      failureRetryable: false,
      selectionRevision: null,
      dispatchAfter: null,
    });
    expect(
      await db.mediaAssetVersion.findUnique({ where: { id: sharedJob.id } }),
    ).toMatchObject({
      status: "PENDING",
      dispatchAfter: sharedJob.dispatchAfter,
      selectionRevision: 0,
    });
    const restore = {
      action: "restore",
      revision: raw.updatedAt.toISOString(),
      confirmed: true,
    };
    await expect(
      mutateCatalogueTitle(db, editor, title.id, restore, requestId()),
    ).rejects.toBeInstanceOf(PermissionRequiredError);
    const restored = await mutateCatalogueTitle(
      db,
      staff,
      title.id,
      restore,
      requestId(),
    );
    expect(restored).toMatchObject({
      id: title.id,
      publicationStatus: "DRAFT",
      credits: [{ id: credit.id }],
    });
    expect(await findPublishedCatalogueTitle(db, title.slug)).toBeNull();
    expect(
      (await listCatalogueTitles(db, staff, { q: title.title })).titles[0]?.id,
    ).toBe(title.id);
    expect(
      await db.adminAuditEvent.count({
        where: {
          targetId: title.id,
          action: {
            in: ["catalogue.title.deleted", "catalogue.title.restored"],
          },
        },
      }),
    ).toBe(2);
  });

  it("returns saved title and classification fields while poster readiness updates at the same revision", async () => {
    const { title, staff } = await fixture();
    await db.title.update({
      where: { id: title.id },
      data: { originalTitle: "Original name", isAnime: true },
    });
    const asset = await db.mediaAsset.create({
      data: { titleId: title.id, purpose: "POSTER", sourceType: "POSTER" },
    });
    const version = await db.mediaAssetVersion.create({
      data: {
        id: randomUUID(),
        mediaAssetId: asset.id,
        processingProfile: "poster",
        processingVersion: "v1",
        selectionRevision: 0,
      },
    });
    const pending = await readCatalogueEditor(db, staff, title.id);
    expect(pending.details).toMatchObject({
      title: title.title,
      originalTitle: "Original name",
      isAnime: true,
    });
    expect(pending.posterPending).toBe(true);
    expect(pending.posterUrl).toBeNull();
    expect(pending.blockers).toContain("POSTER_REQUIRED");

    await variant(title.id, asset.id, version.id, "CARD");
    await variant(title.id, asset.id, version.id, "MASTER");
    await db.$transaction([
      db.mediaAssetVersion.update({
        where: { id: version.id },
        data: { status: "READY", activatedAt: new Date() },
      }),
      db.mediaAsset.update({
        where: { id: asset.id },
        data: { currentVersionId: version.id },
      }),
    ]);
    const active = await readCatalogueEditor(db, staff, title.id);
    expect(active.revision).toBe(pending.revision);
    expect(active.posterPending).toBe(false);
    expect(active.blockers).not.toContain("POSTER_REQUIRED");
  });

  it("groups dashboard counts by type and publication status and excludes deleted titles", async () => {
    const { staff } = await fixture();
    const before = await countCatalogueTitlesByStatus(db, staff);
    const marker = randomUUID();
    await db.title.createMany({
      data: [
        {
          title: "Dashboard movie",
          slug: `movie-${marker}`,
          type: "MOVIE",
          publicationStatus: "DRAFT",
        },
        {
          title: "Dashboard show",
          slug: `show-${marker}`,
          type: "SERIES",
          publicationStatus: "ARCHIVED",
        },
        {
          title: "Dashboard game",
          slug: `game-${marker}`,
          type: "GAME",
          publicationStatus: "HIDDEN",
        },
        {
          title: "Dashboard deleted",
          slug: `deleted-${marker}`,
          type: "GAME",
          publicationStatus: "HIDDEN",
          deletedAt: new Date(),
        },
      ],
    });
    const counts = await countCatalogueTitlesByStatus(db, staff);
    for (const [type, status] of [
      ["MOVIE", "DRAFT"],
      ["SERIES", "ARCHIVED"],
      ["GAME", "HIDDEN"],
    ] as const) {
      const matches = (entry: (typeof counts)[number]) =>
        entry.type === type && entry.publicationStatus === status;
      expect(counts.find(matches)?.count).toBe(
        (before.find(matches)?.count ?? 0) + 1,
      );
    }
    await expect(
      countCatalogueTitlesByStatus(db, staffFixture(staff.userId, [])),
    ).rejects.toThrow();
  });
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("searches aliases and filters by type, provider, franchise, release year and status", async () => {
    const { title, reader, marker } = await fixture();
    await db.titleFranchise.create({
      data: {
        title: { connect: { id: title.id } },
        franchise: { create: { name: `Franchise ${marker}` } },
      },
    });
    const filters = parseCatalogueFilters({
      q: `Alias ${marker}`,
      provider: "TMDB",
      type: "MOVIE",
      franchise: marker,
      year: "2001",
      status: "DRAFT",
      page: "100",
    });
    await expect(
      listCatalogueTitles(db, reader, filters),
    ).resolves.toMatchObject({ page: 1, total: 1, titles: [{ id: title.id }] });
    await expect(
      listCatalogueTitles(db, reader, { ...filters, status: "PUBLISHED" }),
    ).resolves.toMatchObject({ total: 0 });
    await expect(
      listCatalogueTitles(db, staffFixture(reader.userId, []), filters),
    ).rejects.toThrow();
  });

  it("edits requested fields, adds credits and a directed relationship, preserves existing data and rejects stale saves", async () => {
    const { title, staff, reader, marker } = await fixture();
    const key = randomUUID();
    const [person, target, fitted] = await Promise.all([
      db.person.create({
        data: {
          name: "Canonical credit fixture",
          biography: "Shared biography",
        },
      }),
      db.title.create({
        data: {
          title: "Sequel fixture",
          slug: `sequel-${key}-2002`,
          type: "MOVIE",
        },
      }),
      poster(title.id),
    ]);
    const original = await readCatalogueEditor(db, staff, title.id);
    const request = {
      action: "save",
      revision: original.revision,
      changes: {
        details: { overview: "A corrected overview for this movie." },
        movie: { runtimeMinutes: 110 },
        credits: [
          {
            personId: person.id,
            type: "CAST",
            characterName: "Lead",
            job: null,
            department: null,
            featuredOrder: 1,
            displayOrder: 1,
          },
        ],
        relations: [{ targetTitleId: target.id, type: "SEQUEL" }],
      },
    };
    await expect(
      mutateCatalogueTitle(db, reader, title.id, request, requestId()),
    ).rejects.toThrow();
    const updates = await Promise.allSettled([
      mutateCatalogueTitle(db, staff, title.id, request, requestId()),
      mutateCatalogueTitle(db, staff, title.id, request, requestId()),
    ]);
    expect(
      updates.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      updates.find((result) => result.status === "rejected"),
    ).toMatchObject({ reason: { code: "STALE" } });
    expect(await readCatalogueEditor(db, staff, title.id)).toMatchObject({
      slug: title.slug,
      details: {
        title: title.title,
        release: { precision: "DAY", date: "2001-08-09" },
      },
      movie: { runtimeMinutes: 110 },
      credits: [{ personId: person.id }],
      aliases: [{ name: `Alias ${marker}` }],
      relations: [{ targetTitleId: target.id, type: "SEQUEL" }],
    });
    expect(await readCatalogueEditor(db, staff, target.id)).toMatchObject({
      incomingRelations: [{ type: "SEQUEL", source: { id: title.id } }],
    });
    expect(
      await db.mediaAsset.findUniqueOrThrow({ where: { id: fitted.asset.id } }),
    ).toMatchObject({ currentVersionId: fitted.version.id });
    expect(
      await db.person.findUniqueOrThrow({ where: { id: person.id } }),
    ).toMatchObject({ biography: "Shared biography" });
    expect(
      await db.adminAuditEvent.count({
        where: { action: "catalogue.title.edited", targetId: title.id },
      }),
    ).toBe(1);
  });

  it("requires verified active poster variants and approval before publishing, then removes public access upon unpublishing", async () => {
    const { title, staff, reader } = await fixture();
    const initial = await readCatalogueEditor(db, staff, title.id);
    const publish = {
      action: "publish",
      confirmed: true,
      revision: initial.revision,
    };
    await expect(
      findPublishedCatalogueTitle(db, title.slug),
    ).resolves.toBeNull();
    await expect(
      mutateCatalogueTitle(db, reader, title.id, publish, requestId()),
    ).rejects.toThrow();
    await expect(
      mutateCatalogueTitle(db, staff, title.id, publish, requestId()),
    ).rejects.toMatchObject({ blockers: ["POSTER_REQUIRED"] });
    const { asset, version } = await poster(title.id);
    await variant(title.id, asset.id, version.id, "CARD");
    await expect(
      mutateCatalogueTitle(db, staff, title.id, publish, requestId()),
    ).rejects.toMatchObject({ code: "NOT_READY" });
    await variant(title.id, asset.id, version.id, "MASTER");
    const master = await db.mediaVariant.findFirstOrThrow({
      where: { versionId: version.id, type: "MASTER" },
    });
    const foreignKey = catalogueObjectKey(
      {
        ownerType: "TITLE",
        ownerId: randomUUID(),
        mediaAssetId: asset.id,
        mediaAssetVersionId: version.id,
      },
      "MASTER",
      "webp",
    );
    for (const data of [
      { objectKey: foreignKey },
      { contentHash: "unverified" },
    ]) {
      await db.mediaVariant.update({ where: { id: master.id }, data });
      await expect(
        mutateCatalogueTitle(db, staff, title.id, publish, requestId()),
      ).rejects.toMatchObject({ blockers: ["POSTER_REQUIRED"] });
      await db.mediaVariant.update({
        where: { id: master.id },
        data: { objectKey: master.objectKey, contentHash: master.contentHash },
      });
    }
    await db.mediaAssetVersion.update({
      where: { id: version.id },
      data: { failureStage: "storage-integrity" },
    });
    await expect(
      mutateCatalogueTitle(db, staff, title.id, publish, requestId()),
    ).rejects.toMatchObject({ code: "NOT_READY" });
    await db.mediaAssetVersion.update({
      where: { id: version.id },
      data: { failureStage: null },
    });
    const published = await mutateCatalogueTitle(
      db,
      staff,
      title.id,
      publish,
      requestId(),
    );
    expect(published.publicationStatus).toBe("PUBLISHED");
    await expect(
      findPublishedCatalogueTitle(db, title.slug),
    ).resolves.toMatchObject({ title: title.title });
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        title.id,
        {
          action: "save",
          revision: published.revision,
          changes: { details: { overview: null } },
        },
        requestId(),
      ),
    ).rejects.toMatchObject({ blockers: ["OVERVIEW_REQUIRED"] });
    await mutateCatalogueTitle(
      db,
      staff,
      title.id,
      { action: "unpublish", confirmed: true, revision: published.revision },
      requestId(),
    );
    await expect(
      findPublishedCatalogueTitle(db, title.slug),
    ).resolves.toBeNull();
    const events = await db.adminAuditEvent.findMany({
      where: { targetId: title.id },
      orderBy: { createdAt: "asc" },
      select: { action: true },
    });
    expect(events.map((event) => event.action)).toEqual([
      "catalogue.title.published",
      "catalogue.title.unpublished",
    ]);
  });

  it("queues canonical artwork replacement without changing the active artwork and rejects foreign assets", async () => {
    const { title, staff, reader } = await fixture();
    const other = await fixture();
    const { asset, version } = await poster(title.id);
    const input = {
      action: "manualMedia",
      purpose: "POSTER",
      url: "https://image.tmdb.org/t/p/original/new-fixture.jpg",
      assetId: asset.id,
      revision: 0,
      selectionId: null,
    } as const;
    await expect(
      executeCatalogueMediaAction(db, reader, title.id, input, requestId()),
    ).rejects.toThrow();
    await expect(
      executeCatalogueMediaAction(
        db,
        staff,
        title.id,
        {
          ...input,
          url: "https://images.igdb.com/igdb/image/upload/t_original/mismatched.jpg",
        },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      executeCatalogueMediaAction(
        db,
        staff,
        other.title.id,
        input,
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      executeCatalogueMediaAction(db, staff, title.id, input, requestId()),
    ).resolves.toMatchObject({
      items: [{ state: "QUEUED", currentVersionId: version.id }],
    });
    await expect(
      executeCatalogueMediaAction(db, staff, title.id, input, requestId()),
    ).rejects.toMatchObject({ code: "MEDIA_SELECTION_CONFLICT" });
    expect(
      await db.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } }),
    ).toMatchObject({ currentVersionId: version.id });
  });

  it("enforces type, season artwork, chronology and featured-credit rules on canonical writes", async () => {
    const { staff, marker } = await fixture();
    const [series, game, person, secondPerson, provider] = await Promise.all([
      db.title.create({
        data: {
          title: "Series audit fixture",
          slug: `series-audit-${marker}-2010`,
          type: "SERIES",
          primaryReleaseDate: new Date("2010-08-20"),
          series: { create: { numberOfSeasons: 1 } },
          seasons: { create: [{ seasonNumber: 0 }, { seasonNumber: 1 }] },
        },
        include: { seasons: true },
      }),
      db.title.create({
        data: {
          title: "Game audit fixture",
          slug: `game-audit-${marker}-2010`,
          type: "GAME",
          game: { create: {} },
        },
      }),
      db.person.create({ data: { name: "Featured fixture one" } }),
      db.person.create({ data: { name: "Featured fixture two" } }),
      db.watchProvider.create({
        data: { name: "Netflix", provider: "TMDB", providerId: marker },
      }),
    ]);
    const credit = {
      personId: person.id,
      type: "CREW",
      characterName: null,
      job: "Director",
      department: null,
      displayOrder: null,
      featuredOrder: 0,
    };
    for (const changes of [
      { series: { lastAirDate: "2010-08-19" } },
      {
        videos: [
          {
            platform: "YouTube",
            externalKey: "123456789ab",
            type: "GAMEPLAY",
            name: "Gameplay",
            official: null,
            languageCode: null,
            selected: true,
            isPrimary: false,
          },
        ],
      },
      { credits: [credit, { ...credit, personId: secondPerson.id }] },
      {
        credits: [
          credit,
          { ...credit, type: "CREATOR", job: "Creator", featuredOrder: 1 },
        ],
      },
    ]) {
      await expect(
        mutateCatalogueTitle(
          db,
          staff,
          series.id,
          {
            action: "save",
            revision: series.updatedAt.toISOString(),
            changes,
          },
          requestId(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_EDIT" });
    }
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        game.id,
        {
          action: "save",
          revision: game.updatedAt.toISOString(),
          changes: {
            availability: [
              {
                watchProviderId: provider.id,
                regionCode: "IN",
                accessType: "SUBSCRIPTION",
                watchUrl: null,
              },
            ],
          },
        },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_EDIT" });
    const seasonId = series.seasons.find(
      (season) => season.seasonNumber === 1,
    )!.id;
    const artwork = {
      action: "manualMedia",
      purpose: "POSTER",
      url: source,
      assetId: null,
      revision: null,
      selectionId: null,
      seasonId,
    } as const;
    await expect(
      executeCatalogueMediaAction(db, staff, series.id, artwork, requestId()),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(
      await executeCatalogueMediaAction(
        db,
        staff,
        series.id,
        { action: "mediaStatus" },
        requestId(),
      ),
    ).toMatchObject({ missingArtwork: [] });
    await db.season.create({
      data: { seriesTitleId: series.id, seasonNumber: 2 },
    });
    await expect(
      executeCatalogueMediaAction(db, staff, series.id, artwork, requestId()),
    ).resolves.toMatchObject({ items: [{ state: "QUEUED" }] });
    expect(await db.credit.count({ where: { titleId: series.id } })).toBe(0);
  });

  it("paginates a stable library result and keeps a partial release year searchable", async () => {
    const { reader, marker } = await fixture();
    await db.title.createMany({
      data: Array.from({ length: 25 }, (_, index) => ({
        title: `Page fixture ${marker} ${String(index).padStart(2, "0")}`,
        slug: `page-${marker}-${index}-2014`,
        type: "GAME",
        partialReleaseDate: { precision: "YEAR", year: 2014 },
      })),
    });
    const query = {
      q: `Page fixture ${marker}`,
      type: "GAME",
      year: 2014,
      sort: "title",
    } as const;
    const first = await listCatalogueTitles(db, reader, query);
    const second = await listCatalogueTitles(db, reader, { ...query, page: 2 });
    expect(first).toMatchObject({ total: 25, pages: 2, page: 1 });
    expect(first.titles).toHaveLength(24);
    expect(second.titles.map(({ title }) => title)).toEqual([
      `Page fixture ${marker} 24`,
    ]);
  });

  it("switches primary videos in either input order while preserving provider identity", async () => {
    const { title, staff } = await fixture();
    const base = {
      titleId: title.id,
      platform: "YouTube",
      type: "TRAILER",
      selected: true,
      provider: "TMDB",
    } as const;
    await db.videoAsset.createMany({
      data: [
        {
          ...base,
          externalKey: "123456789ab",
          providerVideoId: "existing-a",
          isPrimary: true,
        },
        { ...base, externalKey: "123456789cd", providerVideoId: "existing-b" },
      ],
    });
    const current = await readCatalogueEditor(db, staff, title.id);
    const videos = [...current.videos].sort(
      (left, right) => Number(left.isPrimary) - Number(right.isPrimary),
    );
    const updated = await mutateCatalogueTitle(
      db,
      staff,
      title.id,
      {
        action: "save",
        revision: current.revision,
        changes: {
          videos: videos.map((video) => ({
            ...video,
            isPrimary: !video.isPrimary,
          })),
        },
      },
      requestId(),
    );
    expect(updated.videos.find((video) => video.isPrimary)?.externalKey).toBe(
      "123456789cd",
    );
    expect(
      await db.videoAsset.findFirst({
        where: { titleId: title.id, isPrimary: true },
      }),
    ).toMatchObject({ providerVideoId: "existing-b" });
  });

  it("saves game platform release precision and approves a series review independently of artwork", async () => {
    const { staff, marker } = await fixture();
    const [game, series, platform] = await Promise.all([
      db.title.create({
        data: {
          type: "GAME",
          slug: `game-${marker}-2001`,
          title: "Game fixture",
          game: { create: {} },
        },
      }),
      db.title.create({
        data: {
          type: "SERIES",
          slug: `series-${marker}-2001`,
          title: "Series fixture",
          overview: "Series overview.",
          primaryReleaseDate: new Date("2001-02-04"),
          series: { create: {} },
        },
      }),
      db.platform.create({
        data: { name: "Platform fixture", slug: `platform-${marker}` },
      }),
    ]);
    const gameResult = await mutateCatalogueTitle(
      db,
      staff,
      game.id,
      {
        action: "save",
        revision: game.updatedAt.toISOString(),
        changes: {
          game: { modes: ["CO_OP"], releaseStatus: "RELEASED" },
          platforms: [
            {
              platformId: platform.id,
              releaseStatus: "RELEASED",
              release: { precision: "QUARTER", year: 2001, quarter: 3 },
            },
          ],
        },
      },
      requestId(),
    );
    expect(gameResult).toMatchObject({
      game: { modes: ["CO_OP"] },
      platforms: [
        {
          platformId: platform.id,
          release: { precision: "QUARTER", year: 2001, quarter: 3 },
        },
      ],
    });
    const seriesResult = await mutateCatalogueTitle(
      db,
      staff,
      series.id,
      {
        action: "save",
        revision: series.updatedAt.toISOString(),
        changes: {
          series: { averageEpisodeRuntime: 47, numberOfSeasons: 1 },
          seasons: [
            {
              seasonNumber: 1,
              name: "First season",
              airDate: "2001-02-04",
              episodeCount: 8,
            },
          ],
        },
      },
      requestId(),
    );
    expect(seriesResult).toMatchObject({
      series: { averageEpisodeRuntime: 47 },
      seasons: [{ seasonNumber: 1, airDate: "2001-02-04", episodeCount: 8 }],
    });
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        series.id,
        {
          action: "approve",
          revision: seriesResult.revision,
          confirmed: true,
        },
        requestId(),
      ),
    ).resolves.toMatchObject({
      reviewStatus: "APPROVED",
      publicationStatus: "DRAFT",
      blockers: ["POSTER_REQUIRED"],
    });
  });
});
