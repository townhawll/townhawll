import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { providerMappingKey } from "@townhawll/integrations/identity";
import { mediaCandidateKey } from "@townhawll/integrations/selection";
import type { MediaCandidate } from "@townhawll/integrations/contracts";
import { staffFixture } from "../fixtures.ts";
import { createEditorialService } from "./service.ts";
import { createEditorialRepository } from "./repository.ts";
import { contributorHandoff } from "./contributors.fixtures.ts";
import { reserveSelectedArtwork } from "../catalogue-media.ts";
import { handoff } from "./fixtures.ts";
import {
  editPersonBiography,
  editorialField,
  missing,
  values,
} from "./document.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Use a disposable local PostgreSQL test database.");
}
const externalId = () => String(randomInt(1000000, 2000000000));
let db: typeof import("@townhawll/db").db;
let repository: ReturnType<typeof createEditorialRepository>;
async function setup() {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, emailVerified: new Date() },
  });
  const staff = staffFixture(user.id, ["CONTENT_EDITOR"]);
  const service = createEditorialService({
    requireStaff: () => Promise.resolve(staff),
    repository,
    rateLimit: () =>
      Promise.resolve({ allowed: true, remaining: 100, retryAfterSeconds: 0 }),
  });
  return { staff, service };
}

describe.skipIf(!enabled)("accepted editorial catalogue persistence", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    repository = createEditorialRepository(db);
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("reserves hero, season and shared-person profiles without replacing an existing portrait", async () => {
    const title = await db.title.create({
      data: {
        title: "Artwork profile fixture",
        slug: randomUUID(),
        type: "SERIES",
        series: { create: {} },
      },
    });
    const season = await db.season.create({
      data: { seriesTitleId: title.id, seasonNumber: 1, name: "Season 1" },
    });
    const person = await db.person.create({
      data: { name: "Shared artwork fixture" },
    });
    const base = "https://image.tmdb.org/t/p/original/";
    await db.$transaction(async (tx) => {
      await reserveSelectedArtwork(tx, {
        titleId: title.id,
        purpose: "HERO_ART",
        sourceType: "BACKDROP",
        providerSourceUrl: base + "hero.jpg",
      });
      await reserveSelectedArtwork(tx, {
        seasonId: season.id,
        purpose: "POSTER",
        sourceType: "POSTER",
        providerSourceUrl: base + "season.jpg",
      });
      await reserveSelectedArtwork(tx, {
        personId: person.id,
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
        providerSourceUrl: base + "portrait.jpg",
      });
      await reserveSelectedArtwork(tx, {
        personId: person.id,
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
        providerSourceUrl: base + "different-portrait.jpg",
      });
    });
    const rows = await db.mediaAssetVersion.findMany({
      where: {
        asset: {
          OR: [
            { titleId: title.id },
            { seasonId: season.id },
            { personId: person.id },
          ],
        },
      },
      orderBy: { processingProfile: "asc" },
      select: { processingProfile: true, providerSourceUrl: true },
    });
    expect(rows).toEqual([
      { processingProfile: "hero", providerSourceUrl: base + "hero.jpg" },
      {
        processingProfile: "portrait",
        providerSourceUrl: base + "portrait.jpg",
      },
      { processingProfile: "poster", providerSourceUrl: base + "season.jpg" },
    ]);
  });

  it("rejects a provider identity that enters the catalogue after final review", async () => {
    const { staff, service } = await setup();
    const source = handoff("MOVIE", externalId());
    const provider = source.candidate.title.mappings[0]!;
    const { draft } = await repository.create(staff, source, randomUUID());
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 7,
        edits: {
          ...draft.document.edits,
          changes: { title: { isAnime: editorialField(false, provider) } },
        },
      },
      randomUUID(),
    );
    const checked = await service.review(
      { action: "review", id: draft.id, revision: saved.revision },
      randomUUID(),
    );
    expect(checked.review.errors).toEqual([]);
    const identity = providerMappingKey(source.candidate.title.identity);
    const existing = await db.title.create({
      data: {
        type: "MOVIE",
        title: "Existing movie",
        slug: `existing-movie-${externalId()}-2020`,
        movie: { create: {} },
        providerMappings: { create: identity },
      },
    });
    await expect(
      service.submit(
        { action: "submit", id: draft.id, revision: checked.draft.revision },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "IMPORT_DUPLICATE" });
    expect(
      await db.titleProviderMapping.findUnique({
        where: { provider_providerId: identity },
      }),
    ).toMatchObject({ titleId: existing.id });
    expect(
      await db.editorialImportDraft.findUnique({ where: { id: draft.id } }),
    ).toMatchObject({ importedTitleId: null });
  });

  it("rolls back an ambiguous franchise and retries after an explicit resolution", async () => {
    const { staff, service } = await setup();
    const source = handoff("MOVIE", externalId());
    const provider = source.candidate.title.mappings[0]!;
    const franchise = await db.franchise.create({
      data: { name: `Unmapped franchise ${externalId()}` },
    });
    const group = {
      identity: {
        provider: "TMDB",
        entity: "collection",
        id: externalId(),
      } as const,
      name: franchise.name,
      provenance: provider,
    };
    source.candidate.franchises = editorialField([group], provider);
    const { draft } = await repository.create(staff, source, randomUUID());
    const edits = {
      ...draft.document.edits,
      changes: {
        ...draft.document.edits.changes,
        title: { isAnime: editorialField(false, provider) },
        franchises: editorialField([group], provider),
      },
    };
    const saved = await repository.save(
      staff,
      { id: draft.id, revision: draft.revision, currentStep: 7, edits },
      randomUUID(),
    );
    const checked = await service.review(
      { action: "review", id: draft.id, revision: saved.revision },
      randomUUID(),
    );
    expect(checked.review.errors).toEqual([]);
    const before = await db.title.count();
    await expect(
      service.submit(
        { action: "submit", id: draft.id, revision: checked.draft.revision },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "IMPORT_RELATION_CONFLICT" });
    expect(await db.title.count()).toBe(before);
    expect(
      await db.catalogueImportOperation.count({
        where: {
          provider: source.candidate.title.identity.provider,
          providerEntity: source.candidate.title.identity.entity,
          providerExternalId: source.candidate.title.identity.id,
        },
      }),
    ).toBe(0);
    expect(
      await db.adminAuditEvent.count({
        where: {
          action: "catalogue.import.submission_failed",
          targetId: draft.id,
        },
      }),
    ).toBe(1);
    expect(
      await db.titleProviderMapping.findUnique({
        where: {
          provider_providerId: providerMappingKey(
            source.candidate.title.identity,
          ),
        },
      }),
    ).toBeNull();
    expect(
      await db.editorialImportDraft.findUnique({ where: { id: draft.id } }),
    ).toMatchObject({
      importedTitleId: null,
      revision: checked.draft.revision,
    });
    const resolved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: checked.draft.revision,
        currentStep: 7,
        edits: {
          ...edits,
          catalogueFranchises: [{ id: franchise.id, name: franchise.name }],
          changes: {
            ...edits.changes,
            franchises: editorialField([], provider),
          },
        },
      },
      randomUUID(),
    );
    const ready = await service.review(
      { action: "review", id: draft.id, revision: resolved.revision },
      randomUUID(),
    );
    expect(ready.review.errors).toEqual([]);
    const result = await service.submit(
      { action: "submit", id: draft.id, revision: ready.draft.revision },
      randomUUID(),
    );
    expect(
      await db.titleFranchise.findMany({ where: { titleId: result.id } }),
    ).toMatchObject([{ franchiseId: franchise.id }]);
  });

  it("writes the approved movie graph exactly once and protects existing people", async () => {
    const { staff, service } = await setup();
    const directorId = externalId(),
      actorId = externalId(),
      unfeaturedId = externalId();
    const existing = await db.person.create({
      data: {
        name: "Existing director",
        biography: "Protected canonical biography.",
        mappings: {
          create: { provider: "TMDB", providerPersonId: directorId },
        },
      },
    });
    const source = contributorHandoff(
      "MOVIE",
      [
        { id: directorId, job: "Director" },
        { id: actorId, job: null, type: "CAST", order: 3, character: "Hero" },
        { id: unfeaturedId, job: "Sound" },
      ],
      externalId(),
    );
    const provider = source.candidate.title.mappings[0]!;
    const actor = source.candidate.people[1]!;
    actor.birthday = editorialField("1985-06-23", actor.provenance);
    actor.placeOfBirth = editorialField(
      "London, United Kingdom",
      actor.provenance,
    );
    source.candidate.title.overview = editorialField(
      "Original, unselected provider overview.",
      provider,
    );
    source.candidate.people[2]!.biography = editorialField(
      "Unaccepted provider biography.",
      source.candidate.people[2]!.provenance,
    );
    const franchise = {
      identity: {
        provider: "TMDB",
        entity: "collection",
        id: externalId(),
      } as const,
      name: `Film series ${source.candidate.title.identity.id}`,
      type: "SERIES" as const,
      provenance: provider,
    };
    source.candidate.franchises = editorialField([franchise], provider);
    const image = (id: string): MediaCandidate => ({
      owner: { kind: "TITLE", identity: source.candidate.title.identity },
      purpose: "POSTER",
      sourceType: "POSTER",
      providerAssetId: `/${id}.jpg`,
      sourceUrl: `https://image.tmdb.org/t/p/original/${id}.jpg`,
      width: 800,
      height: 1200,
      languageCode: "en",
      provenance: provider,
    });
    const selectedPoster = image("selected");
    source.candidate.title.media = editorialField(
      [selectedPoster, image("unselected")],
      provider,
    );
    const watchProvider = await db.watchProvider.upsert({
      where: { provider_providerId: { provider: "TMDB", providerId: "8" } },
      update: {},
      create: { name: "Netflix", provider: "TMDB", providerId: "8" },
    });
    const genre = await db.genre.findFirstOrThrow({
      where: { stableId: "genres:drama" },
    });
    const keyword = await db.keyword.findFirstOrThrow({
      where: {
        status: "ACTIVE",
        mediaTypes: { has: "MOVIE" },
        requiresAnimeEvidence: false,
      },
      select: { stableId: true, id: true },
    });
    const { draft } = await repository.create(staff, source, randomUUID());
    const title = `Reviewed Movie ${externalId()}`;
    const edits = {
      ...draft.document.edits,
      canonical: { ...draft.document.edits.canonical, title },
      overviewSelection: { source: "CUSTOM" as const, operationId: null },
      featuredCast: [source.candidate.people[1]!.identity],
      featuredCrew: [source.candidate.people[0]!.identity],
      selectedMedia: [
        { key: mediaCandidateKey(selectedPoster), purpose: "POSTER" as const },
      ],
      customVideos: [
        {
          platform: "YouTube" as const,
          externalKey: "abcdefghijk",
          label: "Reviewed trailer",
          type: "TRAILER" as const,
        },
      ],
      selectedVideos: ["YouTube:abcdefghijk"],
      primaryVideoKey: "YouTube:abcdefghijk",
      manualWatchProviders: [
        {
          watchProviderId: watchProvider.id,
          regionCode: "IN",
          accessType: "SUBSCRIPTION" as const,
          watchUrl: "https://www.netflix.com/title/81000000",
        },
      ],
      changes: {
        ...draft.document.edits.changes,
        title: {
          isAnime: editorialField(false, provider),
          overview: editorialField("Approved editorial overview.", provider),
        },
        franchises: editorialField([franchise], provider),
      },
      canonicalTaxonomy: {
        ...draft.document.edits.canonicalTaxonomy,
        genreIds: [genre.stableId!],
        keywordIds: [keyword.stableId!],
        keywordEvidence: [],
      },
    };
    const withBio = editPersonBiography(
      edits as typeof draft.document.edits,
      {
        ...actor,
        name: "Corrected actor name",
        birthday: editorialField("1986-07-24", actor.provenance),
        placeOfBirth: editorialField(
          "Manchester, United Kingdom",
          actor.provenance,
        ),
      },
      "Approved new actor biography.",
    );
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 5,
        edits: withBio,
      },
      randomUUID(),
    );
    let revision = saved.revision;
    for (const person of source.candidate.people.slice(0, 2)) {
      revision = (
        await repository.biography(
          staff,
          {
            id: draft.id,
            revision,
            identity: person.identity,
            decision: "ACCEPTED",
          },
          randomUUID(),
        )
      ).revision;
    }
    const checked = await service.review(
      { action: "review", id: draft.id, revision },
      randomUUID(),
    );
    expect(checked.review.errors).toEqual([]);
    const intent = {
      action: "submit",
      id: draft.id,
      revision: checked.draft.revision,
    };
    const other = await setup();
    await expect(
      other.service.submit(intent, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.submit(
        { ...intent, revision: intent.revision - 1 },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const [first, second] = await Promise.all([
      service.submit(intent, randomUUID()),
      service.submit(intent, randomUUID()),
    ]);
    expect(second).toEqual(first);
    const persisted = await db.title.findUniqueOrThrow({
      where: { id: first.id },
      include: {
        movie: true,
        series: true,
        game: true,
        genres: true,
        keywords: true,
        franchises: { include: { franchise: true } },
        credits: { include: { person: true } },
        importOperations: true,
      },
    });
    expect(persisted).toMatchObject({
      title,
      overview: "Approved editorial overview.",
      type: "MOVIE",
      publicationStatus: "DRAFT",
      reviewStatus: "APPROVED",
      primaryReleaseDate: null,
      partialReleaseDate: { precision: "YEAR", year: 2020 },
      movie: { status: "UNKNOWN" },
      series: null,
      game: null,
      genres: [{ genreId: genre.id }],
      keywords: [{ keywordId: keyword.id }],
      franchises: [{ franchise: { name: franchise.name, type: "SERIES" } }],
      importOperations: [{ status: "SUCCEEDED", attemptCount: 1 }],
    });
    expect(persisted.credits).toHaveLength(3);
    expect(
      persisted.credits.find((credit) => credit.job === "Director"),
    ).toMatchObject({
      type: "CREW",
      job: "Director",
      personId: existing.id,
      featuredOrder: 0,
      person: { biography: existing.biography },
    });
    expect(
      persisted.credits.find((credit) => credit.type === "CAST"),
    ).toMatchObject({
      type: "CAST",
      characterName: "Hero",
      displayOrder: 3,
      featuredOrder: 0,
      person: {
        biography: "Approved new actor biography.",
        name: "Corrected actor name",
        birthday: new Date("1986-07-24"),
        placeOfBirth: "Manchester, United Kingdom",
      },
    });
    expect(
      persisted.credits.find((credit) => credit.job === "Sound"),
    ).toMatchObject({
      job: "Sound",
      featuredOrder: null,
      person: { biography: null },
    });
    expect(
      await db.mediaAsset.findMany({
        where: { titleId: first.id },
        include: { versions: true },
      }),
    ).toMatchObject([
      {
        purpose: "POSTER",
        providerAssetId: selectedPoster.providerAssetId,
        versions: [
          {
            status: "PENDING",
            processingProfile: "poster",
            selectionRevision: 0,
            dispatchAfter: expect.any(Date) as Date,
          },
        ],
      },
    ]);
    expect(
      await db.videoAsset.findMany({ where: { titleId: first.id } }),
    ).toMatchObject([
      { name: "Reviewed trailer", selected: true, isPrimary: true },
    ]);
    expect(
      await db.titleWatchProvider.findMany({ where: { titleId: first.id } }),
    ).toMatchObject([
      {
        watchProviderId: watchProvider.id,
        regionCode: "IN",
        watchUrl: "https://www.netflix.com/title/81000000",
      },
    ]);
    expect((await service.get(draft.id, randomUUID())).importedTitle).toEqual(
      first,
    );
    expect(await service.mediaStatus(draft.id, randomUUID())).toMatchObject({
      posterReady: false,
      items: [{ purpose: "POSTER", state: "QUEUED", canRetry: false }],
    });
    const artwork = await db.mediaAssetVersion.findFirstOrThrow({
      where: { asset: { titleId: first.id, purpose: "POSTER" } },
    });
    await db.mediaAssetVersion.update({
      where: { id: artwork.id },
      data: {
        dispatchAfter: null,
        status: "FAILED",
        failureStage: "storage",
        failureMessage: "UPLOAD_FAILED",
        failureRetryable: true,
      },
    });
    await expect(
      other.service.retryMedia(draft.id, artwork.id, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(
      await service.retryMedia(draft.id, artwork.id, randomUUID()),
    ).toMatchObject({
      items: [{ operationId: artwork.id, state: "QUEUED" }],
    });
    await expect(
      service.retryMedia(draft.id, artwork.id, randomUUID()),
    ).rejects.toMatchObject({ code: "MEDIA_RETRY_UNAVAILABLE" });
    expect(
      await db.adminAuditEvent.count({
        where: { action: "catalogue.media.retry", targetId: artwork.id },
      }),
    ).toBe(1);
    const replacement = {
      action: "replaceMedia",
      id: draft.id,
      key: mediaCandidateKey(image("unselected")),
      purpose: "POSTER",
      assetId: artwork.mediaAssetId,
      revision: 0,
      selectionId: artwork.id,
    };
    await expect(
      other.service.replaceMedia(replacement, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.replaceMedia({ ...replacement, revision: 1 }, randomUUID()),
    ).rejects.toMatchObject({ code: "MEDIA_SELECTION_CONFLICT" });
    const changed = await service.replaceMedia(replacement, randomUUID());
    expect(changed.items[0]).toMatchObject({
      state: "QUEUED",
      selectedPreviewUrl: expect.stringContaining("unselected.jpg") as string,
    });
    expect(changed.items[0]?.operationId).not.toBe(artwork.id);
    expect(
      await db.mediaAssetVersion.findUniqueOrThrow({
        where: { id: artwork.id },
      }),
    ).toMatchObject({ selectionRevision: null, dispatchAfter: null });
    await expect(
      service.replaceMedia(replacement, randomUUID()),
    ).rejects.toMatchObject({ code: "MEDIA_SELECTION_CONFLICT" });
    await expect(
      other.service.rollbackMedia(
        {
          action: "rollbackMedia",
          id: draft.id,
          assetId: artwork.mediaAssetId,
          versionId: artwork.id,
          currentVersionId: artwork.id,
          revision: 0,
          confirmed: true,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.save(
        {
          id: draft.id,
          revision: intent.revision + 1,
          currentStep: 7,
          edits: saved.document.edits,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "IMPORTED" });
  });

  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "submits a standalone %s with the matching metadata model",
    async (type) => {
      const { staff, service } = await setup();
      const source =
        type === "SERIES"
          ? contributorHandoff(
              type,
              [{ id: externalId(), job: "Creator", type: "CREATOR" }],
              externalId(),
            )
          : handoff(type, externalId());
      const provider = source.candidate.title.mappings[0]!;
      const providerOverview = "A small town follows a long-running mystery.";
      if (type === "MOVIE")
        source.candidate.title.certifications = editorialField(
          [
            {
              certification: "R",
              system: "MPA",
              country: "US",
              provenance: provider,
            },
          ],
          provider,
        );
      if (type === "MOVIE")
        source.candidate.title.overview = editorialField(
          "Provider text that the editor explicitly cleared.",
          provider,
        );
      if (type === "SERIES")
        source.candidate.title.overview = editorialField(
          providerOverview,
          provider,
        );
      if (type === "SERIES")
        source.candidate.seasons = editorialField(
          [
            {
              identity: {
                provider: "TMDB",
                entity: "season",
                id: externalId(),
              },
              seriesIdentity: source.candidate.title.identity,
              seasonNumber: 1,
              name: "Season 1",
              airDate: editorialField("2020-01-02", provider),
              episodeCount: editorialField(8, provider),
              media: { state: "missing", reason: "NOT_PROVIDED" },
              provenance: provider,
            },
          ],
          provider,
        );
      if ("game" in source.candidate) {
        const platform = {
          provider: "IGDB",
          entity: "platform",
          id: externalId(),
        } as const;
        const releaseEvent = {
          providerRecordId: externalId(),
          platformIdentity: platform,
          date: editorialField(
            { precision: "DAY" as const, date: "2020-02-01" },
            provider,
          ),
          sourceTimestamp: null,
          sourceDateFormat: "YYYYMMDD",
          sourceComponents: { year: 2020, month: 2, day: 1 },
          sourceLabel: "Feb 1, 2020",
          region: "Worldwide",
          status: "Released",
          provenance: provider,
        };
        source.candidate.game.releaseEvents = editorialField(
          [releaseEvent],
          provider,
        );
        source.candidate.game.platforms = editorialField(
          [
            {
              identity: platform,
              name: editorialField("PC", provider),
              abbreviation: editorialField("PC", provider),
              releases: [releaseEvent],
              provenance: provider,
            },
          ],
          provider,
        );
        const relation = await db.title.create({
          data: {
            title: `Related ${externalId()}`,
            slug: `related-${externalId()}-2020`,
            type: "GAME",
            game: { create: {} },
            providerMappings: {
              create: providerMappingKey({
                provider: "IGDB",
                entity: "game",
                id: externalId(),
              }),
            },
          },
          include: { providerMappings: true },
        });
        source.candidate.game.relationships = editorialField(
          [
            {
              sourceIdentity: source.candidate.title.identity,
              targetIdentity: {
                provider: "IGDB",
                entity: "game",
                id: relation.providerMappings[0]!.providerId.slice(5),
              },
              type: "SEQUEL",
              sourceField: "test",
              relatedName: editorialField(relation.title, provider),
              provenance: provider,
            },
            {
              sourceIdentity: source.candidate.title.identity,
              targetIdentity: {
                provider: "IGDB",
                entity: "game",
                id: externalId(),
              },
              type: "DLC",
              sourceField: "test",
              relatedName: editorialField("Missing", provider),
              provenance: provider,
            },
          ],
          provider,
        );
      }
      const { draft } = await repository.create(staff, source, randomUUID());
      const saved = await repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 7,
          edits: {
            ...draft.document.edits,
            featuredCrew: [],
            ...(type === "SERIES"
              ? { overviewSelection: { source: "PROVIDER", operationId: null } }
              : type === "MOVIE"
                ? { overviewSelection: { source: "CUSTOM", operationId: null } }
                : {}),
            ...(type === "GAME"
              ? {
                  canonicalTaxonomy: {
                    genreIds: ["genres:adventure"],
                    keywordIds: ["keywords:crafting"],
                    keywordEvidence: [],
                  },
                }
              : {}),
            changes: {
              ...draft.document.edits.changes,
              ...("game" in source.candidate
                ? {
                    game: {
                      platforms: editorialField(
                        values(source.candidate.game.platforms).map(
                          (platform) => ({
                            ...platform,
                            releases: platform.releases.map((event) => ({
                              ...event,
                              date: editorialField(
                                {
                                  precision: "DAY" as const,
                                  date: "2020-03-01",
                                },
                                provider,
                              ),
                            })),
                          }),
                        ),
                        provider,
                      ),
                    },
                  }
                : {}),
              title: {
                isAnime: editorialField(false, provider),
                ...(type === "MOVIE"
                  ? {
                      overview: missing,
                      ageRatingOverride: { bucket: "7+" as const },
                    }
                  : {}),
                ...(type === "SERIES"
                  ? { overview: editorialField(providerOverview, provider) }
                  : {}),
              },
            },
          },
        },
        randomUUID(),
      );
      await expect(
        service.submit(
          { action: "submit", id: draft.id, revision: saved.revision },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "NOT_READY" });
      const checked = await service.review(
        { action: "review", id: draft.id, revision: saved.revision },
        randomUUID(),
      );
      expect(checked.review.errors).toEqual([]);
      const result = await service.submit(
        { action: "submit", id: draft.id, revision: checked.draft.revision },
        randomUUID(),
      );
      const record = await db.title.findUniqueOrThrow({
        where: { id: result.id },
        include: {
          movie: true,
          series: true,
          game: true,
          seasons: true,
          gamePlatforms: true,
          outgoingRelations: true,
          franchises: true,
          credits: true,
          genres: { include: { genre: true } },
          keywords: { include: { keyword: true } },
        },
      });
      expect(record).toMatchObject({
        type,
        overview: type === "SERIES" ? providerOverview : null,
        franchises: [],
        ageRatingSource: type === "MOVIE" ? "MANUAL" : "AUTOMATIC",
      });
      expect(record).not.toHaveProperty("providerCertifications");
      if (type === "MOVIE") {
        expect(record).toMatchObject({
          normalizedAgeRating: "7+",
          effectiveCertification: null,
          effectiveCertificationCountry: null,
          effectiveCertificationSystem: null,
        });
        const audit = await db.adminAuditEvent.findFirstOrThrow({
          where: { action: "catalogue.draft.saved", targetId: draft.id },
        });
        expect(audit.changes).toMatchObject({
          ageRatingOverride: {
            source: "MANUAL",
            after: "7+",
            hasReason: false,
            hasEvidence: false,
          },
        });
      }
      expect(Boolean(record.movie)).toBe(type === "MOVIE");
      expect(Boolean(record.series)).toBe(type === "SERIES");
      expect(Boolean(record.game)).toBe(type === "GAME");
      expect(record.seasons).toHaveLength(type === "SERIES" ? 1 : 0);
      expect(record.credits).toHaveLength(type === "SERIES" ? 1 : 0);
      if (type === "SERIES")
        expect(record.credits[0]).toMatchObject({
          type: "CREATOR",
          job: "Creator",
          featuredOrder: null,
        });
      if (type === "GAME") {
        expect(record.gamePlatforms[0]?.releaseDate?.toISOString()).toBe(
          "2020-03-01T00:00:00.000Z",
        );
        expect(record.genres.map(({ genre }) => genre.stableId)).toEqual([
          "genres:adventure",
        ]);
        expect(record.keywords.map(({ keyword }) => keyword.stableId)).toEqual([
          "keywords:crafting",
        ]);
      }
      expect(record.gamePlatforms).toHaveLength(type === "GAME" ? 1 : 0);
      expect(record.outgoingRelations).toHaveLength(type === "GAME" ? 1 : 0);
    },
  );
});
