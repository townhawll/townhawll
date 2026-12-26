import { afterEach, describe, expect, it, vi } from "vitest";

import { titleDetailsCandidateSchema } from "../../catalogue-candidates.ts";
import type { CandidateField } from "../../contracts.ts";
import { ProviderHttpError } from "../../http/index.ts";
import { providerIdentityKey, providerMappingKey } from "../../identity.ts";
import { createTmdbAdapter } from "./index.ts";
import { movie, person, series } from "./fixtures.ts";
import { normalizeTitle } from "./normalize.ts";
import { movieSchema } from "./schemas.ts";

const instant = "2026-10-20T12:00:00.000Z";
function value<T>(field: CandidateField<T>): T {
  expect(field.state).toBe("known");
  if (field.state !== "known") throw new Error("Expected known fixture value.");
  return field.value;
}
function setup(route: (url: URL) => unknown = () => movie) {
  const fetch = vi.fn<typeof globalThis.fetch>((input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const response = route(url);
    return Promise.resolve(
      response instanceof Response ? response : Response.json(response),
    );
  });
  const logger = { warn: vi.fn() };
  const adapter = createTmdbAdapter(
    {
      accessToken: "test-secret",
      http: { requestsPerSecond: 100, maxAttempts: 1 },
    },
    { fetch, now: () => new Date(instant), logger },
  );
  return { adapter, fetch, logger };
}
afterEach(() => {
  vi.useRealTimers();
});

it("validates paginated TMDB person discovery and normalizes profile candidates", async () => {
  const { adapter } = setup((url) => {
    expect(url.pathname).toBe("/3/search/person");
    expect(url.searchParams.get("query")).toBe("Actor");
    expect(url.searchParams.get("include_adult")).toBe("false");
    return {
      page: 2,
      total_pages: 3,
      results: [
        { id: 42, name: "  The   Actor ", profile_path: "/person.jpg" },
      ],
    };
  });
  const page = await adapter.searchPeople({ query: "Actor", page: 2 });
  expect(page.nextPage).toBe(3);
  expect(page.people).toMatchObject([
    {
      identity: { provider: "TMDB", entity: "person", id: "42" },
      name: "The Actor",
      media: { state: "known", value: [{ purpose: "PERSON_IMAGE" }] },
    },
  ]);
  await expect(
    adapter.searchPeople({ query: "Actor", page: 1 }),
  ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

describe("canonical artwork lookup", () => {
  it("returns scoped season images and refuses a mismatched TMDB season identity", async () => {
    const { adapter } = setup((url) => {
      expect(url.pathname).toBe("/3/tv/91/season/2");
      expect(url.searchParams.get("append_to_response")).toBe("images");
      return {
        id: 92,
        poster_path: "/primary.jpg",
        images: {
          posters: [
            { file_path: "/alternative.jpg", width: 800, height: 1200 },
          ],
        },
      };
    });
    const target = {
      entity: "season",
      id: "92",
      seriesId: "91",
      seasonNumber: 2,
    } as const;
    const result = await adapter.getArtwork(target);
    expect(result.partial).toBe(false);
    expect(result.images).toMatchObject([
      {
        purpose: "POSTER",
        owner: { kind: "SEASON", identity: { id: "92" } },
        providerAssetId: "/alternative.jpg",
      },
      { purpose: "POSTER", providerAssetId: "/primary.jpg" },
    ]);
    await expect(
      adapter.getArtwork({ ...target, id: "93" }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("retains the primary portrait and reports a partial result when alternatives are unavailable", async () => {
    const { adapter } = setup(() => ({
      id: 42,
      profile_path: "/portrait.jpg",
      images: { profiles: null },
    }));
    await expect(
      adapter.getArtwork({ entity: "person", id: "42" }),
    ).resolves.toMatchObject({
      partial: true,
      images: [
        {
          purpose: "PERSON_IMAGE",
          owner: { kind: "PERSON", identity: { id: "42" } },
          providerAssetId: "/portrait.jpg",
        },
      ],
    });
  });
});

describe("season metadata", () => {
  const seasons = [
    { id: 91, season_number: 0, episode_count: 1, air_date: "2019-01-01" },
    {
      id: 92,
      season_number: 1,
      episode_count: 3,
      air_date: "2020-01-01",
      overview: "  A new mystery unfolds.  ",
    },
    { id: 93, season_number: 2, episode_count: 1, air_date: "2021-01-01" },
  ];
  function episode(
    season_number: number,
    episode_number: number,
    runtime: number | null,
    air_date = "2021-01-01",
  ) {
    return {
      show_id: series.id,
      season_number,
      episode_number,
      runtime,
      air_date,
    };
  }
  it("retains season synopsis and language evidence and weights the series mean by episodes", async () => {
    const t = setup((url) => {
      if (url.pathname.endsWith("/season/1"))
        return {
          id: 92,
          season_number: 1,
          episodes: [
            episode(1, 1, 40),
            episode(1, 2, 50),
            { ...episode(1, 3, 120), episode_type: "special" },
          ],
        };
      if (url.pathname.endsWith("/season/2"))
        return {
          id: 93,
          season_number: 2,
          episodes: [episode(2, 1, 60)],
        };
      expect(url.pathname).not.toContain("/season/");
      return {
        ...series,
        number_of_seasons: 2,
        seasons,
        episode_run_time: [],
        languages: ["de", "DE", "en"],
        spoken_languages: [{ iso_639_1: "de" }],
      };
    });
    const result = await t.adapter.getSeries(String(series.id), {
      seasonRuntimes: true,
    });
    const rows = value(result.seasons);
    expect(rows[0]?.averageEpisodeRuntime).toBeUndefined();
    expect(rows[1]?.overview).toMatchObject({
      value: "A new mystery unfolds.",
      provenance: { identity: { id: "92" } },
    });
    expect(rows[1]?.averageEpisodeRuntime).toMatchObject({
      value: 45,
      certainty: "INFERRED",
      provenance: { identity: { id: "92" } },
    });
    expect(result.title.metadata.averageEpisodeRuntime).toMatchObject({
      value: 50,
      certainty: "INFERRED",
    });
    expect(value(result.sourceSpokenLanguageCodes)).toEqual(["de"]);
    expect(result.sourceSeriesLanguageCodes).toMatchObject({
      value: ["de", "en"],
    });
    expect(result.title.metadata.dubbedLanguageCodes).toMatchObject({
      state: "missing",
    });
    expect(t.fetch).toHaveBeenCalledTimes(3);
  });
  it("preserves the provider headline when season coverage is capped or incomplete", async () => {
    const t = setup((url) => {
      const number = Number(url.pathname.match(/\/season\/(\d+)$/u)?.[1]);
      if (number)
        return {
          id: 100 + number,
          season_number: number,
          episodes: [
            episode(
              number,
              1,
              number === 6 ? null : 70,
              number === 5 ? "2027-01-01" : "2021-01-01",
            ),
          ],
        };
      return {
        ...series,
        number_of_seasons: 6,
        episode_run_time: [45],
        seasons: Array.from({ length: 6 }, (_, i) => ({
          id: 101 + i,
          season_number: 1 + i,
          episode_count: 1,
          air_date: "2020-01-01",
        })),
      };
    });
    const result = await t.adapter.getSeries(String(series.id), {
      seasonRuntimes: true,
    });
    expect(t.fetch).toHaveBeenCalledTimes(5);
    expect(result.title.metadata.averageEpisodeRuntime).toMatchObject({
      value: 45,
      certainty: "PROVIDED",
    });
    expect(
      value(result.seasons).map(
        (season) => season.averageEpisodeRuntime?.state,
      ),
    ).toEqual([undefined, undefined, "known", "known", undefined, undefined]);
  });
  it("keeps Dark's explicit teaser label while retaining TMDB's original type and no spoken-audio claim", async () => {
    const t = setup(() => ({
      ...series,
      id: 70523,
      name: "Dark",
      videos: {
        results: [
          {
            id: "dark-teaser",
            site: "YouTube",
            key: "ESEUoa-mz2c",
            name: "Teaser [Subtitled]",
            type: "Trailer",
            iso_639_1: "en",
          },
        ],
      },
    }));
    const result = await t.adapter.getSeries("70523");
    expect(value(result.title.videos)[0]).toMatchObject({
      type: { value: "TEASER", certainty: "INFERRED" },
      sourceType: "Trailer",
      providerLanguageCode: "en",
      languageCode: { state: "missing" },
    });
  });
});

describe("collection discovery", () => {
  it("lists members of the exact Deadpool collection", async () => {
    const t = setup((url) => {
      expect(url.pathname).toMatch(/collection\/448150$/);
      return {
        id: 448150,
        parts: [
          { id: 293660, title: "Deadpool" },
          { id: 383498, title: "Deadpool 2" },
        ],
      };
    });
    expect(await t.adapter.collectionMembers("448150")).toEqual([
      { id: "293660", name: "Deadpool" },
      { id: "383498", name: "Deadpool 2" },
    ]);
  });
  it("rejects a collection response for another identity", async () => {
    await expect(
      setup(() => ({ id: 12, parts: [] })).adapter.collectionMembers("11"),
    ).rejects.toThrow();
  });
});

describe("TMDB lightweight exact identity lookups", () => {
  it("requests bounded person-level career credits only when explicitly requested", async () => {
    const t = setup((url) => {
      expect(url.searchParams.get("append_to_response")).toBe(
        "images,combined_credits",
      );
      return {
        ...person,
        combined_credits: {
          id: 1,
          cast: [
            {
              id: 123,
              media_type: "movie",
              title: "Earlier Film",
              release_date: "2010-01-02",
              character: "Lead",
            },
            {
              id: 123,
              media_type: "tv",
              name: "Earlier Series",
              first_air_date: "2011-01-02",
              character: "Lead",
            },
            { id: "bad" },
          ],
          crew: [
            {
              id: 123,
              media_type: "movie",
              title: "Earlier Film",
              release_date: "2010-01-02",
              job: "Director",
            },
          ],
        },
      };
    });
    const result = await t.adapter.getPerson("1", { careerCredits: true });
    const credits = value(result.careerCredits!);
    expect(credits).toHaveLength(3);
    expect(credits.map((c) => providerIdentityKey(c.titleIdentity))).toEqual([
      "TMDB:movie:123",
      "TMDB:series:123",
      "TMDB:movie:123",
    ]);
    expect(
      credits.every(
        (c) => c.personIdentity.id === "1" && c.provenance.identity.id === "1",
      ),
    ).toBe(true);
    expect(t.fetch).toHaveBeenCalledOnce();
  });
  it("retains provider aliases and ranks verified career credits before bounding the snapshot", async () => {
    const cast = Array.from({ length: 101 }, (_, index) => ({
      id: index + 1,
      media_type: "movie",
      title: `Film ${index + 1}`,
      vote_count: index,
    }));
    const t = setup(() => ({
      ...person,
      also_known_as: ["Other Spelling", "Other Spelling"],
      combined_credits: { cast, crew: [] },
    }));
    const p = await t.adapter.getPerson("1", { careerCredits: true });
    expect(p.aliases).toEqual(["Other Spelling"]);
    const credits = value(p.careerCredits!);
    expect(credits).toHaveLength(100);
    expect(credits[0]?.title).toBe("Film 101");
  });
  it("ignores mismatched career identities and leaves older person responses compatible", async () => {
    const t = setup(() => ({
      ...person,
      combined_credits: { id: 999, cast: [], crew: [] },
    }));
    expect(
      (await t.adapter.getPerson("1", { careerCredits: true })).careerCredits,
    ).toMatchObject({ state: "missing", reason: "UNAVAILABLE" });
    const old = setup((url) => {
      expect(url.searchParams.get("append_to_response")).toBe("images");
      return person;
    });
    expect((await old.adapter.getPerson("1")).careerCredits).toMatchObject({
      state: "missing",
      reason: "NOT_REQUESTED",
    });
  });
  it("normalizes the actual appended credits shape without a nested person ID", async () => {
    const t = setup(() => ({
      ...person,
      combined_credits: {
        cast: [
          {
            id: 123,
            media_type: "movie",
            title: "Earlier Film",
            release_date: "2010-01-02",
            character: "Lead",
          },
        ],
        crew: [],
      },
    }));
    const result = await t.adapter.getPerson("1", { careerCredits: true });
    expect(value(result.careerCredits!)).toMatchObject([
      {
        personIdentity: { provider: "TMDB", entity: "person", id: "1" },
        title: "Earlier Film",
      },
    ]);
    const wrongParent = setup(() => ({
      ...person,
      id: 999,
      combined_credits: { cast: [], crew: [] },
    }));
    await expect(
      wrongParent.adapter.getPerson("1", { careerCredits: true }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
  it.each(["movie", "series"] as const)(
    "retrieves %s identity data without appended sections or people requests",
    async (type) => {
      const t = setup((url) => {
        expect(url.pathname).toBe(
          type === "movie" ? "/3/movie/254" : "/3/tv/254",
        );
        expect(url.searchParams.has("append_to_response")).toBe(false);
        return type === "movie" ? movie : { ...series, id: 254 };
      });
      const result =
        type === "movie"
          ? await t.adapter.getMovieSummary("254")
          : await t.adapter.getSeriesSummary("254");
      expect(result.identity).toEqual({
        provider: "TMDB",
        entity: type,
        id: "254",
      });
      expect(result).not.toHaveProperty("people");
      expect(result).not.toHaveProperty("recommendations");
      expect(t.fetch).toHaveBeenCalledOnce();
    },
  );
  it("rejects an unexpected identity in a summary response", async () => {
    const t = setup(() => movie);
    await expect(t.adapter.getMovieSummary("999")).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });
});

describe("TMDB search", () => {
  it("searches movies with validated, encoded pagination/filter parameters", async () => {
    const { adapter, fetch } = setup((url) => {
      expect(url.pathname).toBe("/3/search/movie");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        query: "King & Kong",
        page: "2",
        language: "fr-FR",
        year: "2005",
        primary_release_year: "2005",
        region: "FR",
        include_adult: "false",
      });
      return { page: 2, total_pages: 3, total_results: 42, results: [movie] };
    });
    const result = await adapter.searchMovies({
      query: " King & Kong ",
      page: 2,
      language: "fr-FR",
      year: 2005,
      primaryReleaseYear: 2005,
      region: "FR",
    });
    expect(result).toMatchObject({ page: 2, totalPages: 3, totalResults: 42 });
    expect(result.results[0]?.identity).toEqual({
      provider: "TMDB",
      entity: "movie",
      id: "254",
    });
    expect(fetch).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({
        headers: {
          Authorization: "Bearer test-secret",
          Accept: "application/json",
        },
        credentials: "omit",
      }),
    );
  });
  it("searches series and keeps missing dates/languages unknown", async () => {
    const { adapter } = setup((url) => {
      expect(url.pathname).toBe("/3/search/tv");
      expect(url.searchParams.get("first_air_date_year")).toBe("1998");
      return {
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [
          {
            id: 254,
            name: "Unknown series",
            first_air_date: "",
            original_language: "xx",
          },
        ],
      };
    });
    const result = await adapter.searchSeries({
      query: "Unknown",
      firstAirDateYear: 1998,
    });
    expect(result.results[0]).toMatchObject({
      type: "SERIES",
      identity: { entity: "series", id: "254" },
      primaryReleaseDate: { state: "missing" },
      originalLanguageCode: { state: "missing" },
    });
  });
  it("supports genuinely empty search results", async () => {
    const { adapter } = setup(() => ({
      page: 1,
      total_pages: 0,
      total_results: 0,
      results: [],
    }));
    expect((await adapter.searchMovies({ query: "nothing" })).results).toEqual(
      [],
    );
  });
  it.each([
    { query: " " },
    { query: "test", page: 501 },
    { query: "test", language: "../../secret" },
  ])("rejects invalid search inputs before HTTP", async (input) => {
    const { adapter, fetch } = setup();
    await expect(adapter.searchMovies(input)).rejects.toMatchObject({
      code: "INVALID_REQUEST",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("TMDB title normalization", () => {
  it.each(["MOVIE", "SERIES"] as const)(
    "leaves %s anime classification to the editor while retaining provider taxonomy",
    async (kind) => {
      const { adapter } = setup(() => ({
        ...(kind === "MOVIE" ? movie : series),
        original_language: "ja",
        production_countries: [{ iso_3166_1: "JP" }],
        origin_country: ["JP"],
        genres: [{ id: 16, name: "Animation" }],
        keywords: {
          keywords: [
            { id: 1, name: "anime" },
            { id: 2, name: "2d animation" },
          ],
        },
      }));
      const result =
        kind === "MOVIE"
          ? await adapter.getMovie("254")
          : await adapter.getSeries("30991");
      expect(result.title.isAnime).toEqual({
        state: "missing",
        reason: "UNSUPPORTED",
      });
      expect(value(result.keywords).map((keyword) => keyword.name)).toEqual([
        "anime",
        "2d animation",
      ]);
      expect(value(result.genres)[0]?.name).toBe("Animation");
    },
  );
  it("validates malformed genres and preserves missing metadata without classifying anime", async () => {
    const invalid = setup(() => ({ ...movie, genres: "Animation" }));
    await expect(invalid.adapter.getMovie("254")).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
    const absent = setup(() => ({
      ...movie,
      genres: null,
      original_language: null,
      production_countries: null,
      keywords: undefined,
    }));
    const result = await absent.adapter.getMovie("254");
    expect(result.genres).toMatchObject({ state: "missing" });
    expect(result.title.isAnime).toEqual({
      state: "missing",
      reason: "UNSUPPORTED",
    });
  });
  it("retrieves a complete movie using one appended request", async () => {
    const { adapter, fetch, logger } = setup((url) => {
      expect(url.pathname).toBe("/3/movie/254");
      expect(url.searchParams.get("append_to_response")).toContain(
        "release_dates",
      );
      expect(url.searchParams.get("append_to_response")).toContain(
        "watch/providers",
      );
      return movie;
    });
    const candidate = await adapter.getMovie("254");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(titleDetailsCandidateSchema.safeParse(candidate).success).toBe(true);
    expect(candidate.title).toMatchObject({
      type: "MOVIE",
      title: "King Kong",
      metadata: {
        status: "RELEASED",
        runtimeMinutes: { value: 187 },
        productionCountryCodes: { value: ["US"] },
      },
    });
    expect(value(candidate.title.primaryReleaseDate)).toEqual({
      precision: "DAY",
      date: "2005-12-12",
    });
    expect(value(candidate.genres)[0]).toMatchObject({
      identity: { entity: "genre", id: "12" },
      name: "Adventure",
    });
    expect(value(candidate.keywords)[0]).toMatchObject({
      identity: { entity: "keyword", id: "1721" },
    });
    expect(value(candidate.franchises)[0]).toMatchObject({
      identity: { entity: "collection", id: "2936" },
    });
    expect(candidate.title).not.toHaveProperty("publicationStatus");
    expect(candidate.title).not.toHaveProperty("id");
  });

  it("normalizes series seasons, creators, networks, and runtime evidence", async () => {
    const { adapter } = setup(() => series);
    const result = await adapter.getSeries("30991");
    expect(result.title).toMatchObject({
      type: "SERIES",
      metadata: {
        status: "ENDED",
        averageEpisodeRuntime: { value: 25, certainty: "INFERRED" },
        numberOfSeasons: { value: 1 },
        numberOfEpisodes: { value: 26 },
        originCountryCodes: { value: ["JP"] },
      },
    });
    expect(value(result.sourceEpisodeRuntimes)).toEqual([24, 26]);
    const seasons = value(result.seasons);
    expect(seasons.map((season) => season.seasonNumber)).toEqual([0, 1]);
    expect(seasons[0]?.airDate).toEqual({
      state: "missing",
      reason: "NOT_PROVIDED",
    });
    expect(seasons[1]).toMatchObject({
      identity: { entity: "season", id: "92721" },
      episodeCount: { value: 26 },
      provenance: { sourceUrl: "https://www.themoviedb.org/tv/30991/season/1" },
    });
    expect(value(seasons[1]!.media)[0]).toMatchObject({
      owner: { kind: "SEASON", identity: { id: "92721" } },
      purpose: "POSTER",
      providerAssetId: "/season.jpg",
    });
    const companies = value(result.companies);
    expect(
      companies.map((company) => providerMappingKey(company.identity)),
    ).toEqual([
      { provider: "TMDB", providerId: "company:12" },
      { provider: "TMDB", providerId: "network:12" },
    ]);
    expect(result.title.isAnime).toMatchObject({
      state: "missing",
      reason: "UNSUPPORTED",
    });
    expect(result.franchises).toEqual({
      state: "missing",
      reason: "UNSUPPORTED",
    });
  });

  it("preserves TMDB's person-level participation separately from individual character credits", async () => {
    const { adapter } = setup(() => ({
      ...series,
      aggregate_credits: {
        cast: [
          {
            id: 5,
            name: "Voice Actor",
            order: 3,
            total_episode_count: 24,
            roles: [
              { character: "Pilot", credit_id: "first", episode_count: 10 },
              {
                character: "Pilot / Captain",
                credit_id: "second",
                episode_count: 17,
              },
            ],
          },
        ],
        crew: [],
      },
    }));
    const result = await adapter.getSeries("30991");
    const credits = value(result.credits).filter(
      (row) =>
        row.providerCreditId === "first" || row.providerCreditId === "second",
    );
    expect(credits).toHaveLength(2);
    expect(
      credits.map(({ characterName, episodeCount, seriesEpisodeCount }) => [
        characterName,
        episodeCount,
        seriesEpisodeCount,
      ]),
    ).toEqual([
      ["Pilot", 10, 24],
      ["Pilot / Captain", 17, 24],
    ]);
  });

  it("preserves original status and certification values without guessing authority or age bucket", async () => {
    const { adapter } = setup(() => ({
      ...movie,
      status: "Future TMDB status",
    }));
    const result = await adapter.getMovie("254");
    expect(result.title.metadata.status).toBe("UNKNOWN");
    expect(value(result.sourceStatus)).toBe("Future TMDB status");
    expect(value(result.title.certifications)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          certification: "PG-13",
          country: "US",
          system: null,
          releaseType: 3,
          sourceReleaseDate: "2005-12-14T00:00:00Z",
        }),
        expect.objectContaining({
          certification: "UA",
          country: "IN",
          system: "CBFC",
        }),
      ]),
    );
    expect(result.title).not.toHaveProperty("normalizedAgeRating");
  });

  it("does not infer dubbing from spoken languages or video audio from a provider label", async () => {
    const { adapter } = setup();
    const result = await adapter.getMovie("254");
    expect(value(result.sourceSpokenLanguageCodes)).toEqual(["en", "fr"]);
    expect(result.title.metadata).toHaveProperty(
      "originalLanguageCode.value",
      "en",
    );
    expect(result.title.metadata.dubbedLanguageCodes).toEqual({
      state: "missing",
      reason: "UNSUPPORTED",
    });
    expect(value(result.title.videos)[0]).toMatchObject({
      providerLanguageCode: "en",
      languageCode: { state: "missing", reason: "UNSUPPORTED" },
    });
  });

  it("preserves all legitimate person roles and multiple directors", async () => {
    const { adapter } = setup();
    const movieResult = await adapter.getMovie("254");
    expect(
      value(movieResult.credits).filter((credit) => credit.job === "Director"),
    ).toHaveLength(2);
    expect(
      value(movieResult.credits)
        .filter((credit) => credit.personIdentity.id === "2")
        .map((credit) => credit.job),
    ).toEqual(["Director", "Writer"]);
    const { adapter: seriesAdapter } = setup(() => series);
    const seriesResult = await seriesAdapter.getSeries("30991");
    const credits = value(seriesResult.credits);
    expect(
      credits
        .filter((credit) => credit.personIdentity.id === "4")
        .map((credit) => credit.job),
    ).toEqual(["Director", "Series Director", "Creator"]);
    expect(
      credits
        .filter((credit) => credit.personIdentity.id === "5")
        .map((credit) => credit.characterName),
    ).toEqual(["Spike", "Other"]);
    expect(
      seriesResult.people.filter((entry) => entry.identity.id === "4"),
    ).toHaveLength(1);
  });

  it("extracts unranked media and videos with source metadata and provenance", async () => {
    const { adapter } = setup();
    const result = await adapter.getMovie("254");
    const media = value(result.title.media);
    expect(media).toHaveLength(3);
    expect(media[0]).toMatchObject({
      purpose: "POSTER",
      width: 1000,
      height: 1500,
      providerPrimary: true,
      providerAssetId: "/poster.jpg",
      languageCode: "en",
      provenance: { fetchedAt: instant },
    });
    expect(
      media.every(
        (image) =>
          !Object.hasOwn(image, "selected") &&
          !Object.hasOwn(image, "objectKey"),
      ),
    ).toBe(true);
    const videos = value(result.title.videos);
    expect(videos).toHaveLength(2);
    expect(videos[0]).toMatchObject({
      sourceType: "Trailer",
      type: { value: "TRAILER" },
      official: { value: true },
      resolution: 1080,
    });
    expect(videos[1]).toMatchObject({
      platform: "Vimeo",
      sourceType: "Behind the Scenes",
      type: { value: "OTHER" },
    });
  });

  it("omits unknown-language TMDB prose even when its country is US or GB", async () => {
    const { adapter } = setup();
    const aliases = value((await adapter.getMovie("254")).title.aliases);
    expect(aliases).toEqual([]);
  });
  it.each(["MOVIE", "SERIES"] as const)(
    "selects English %s aliases and merges only eligible variants",
    async (type) => {
      const entries = [
        {
          title: "Kong",
          iso_639_1: "en",
          iso_3166_1: "US",
          type: "Working title",
        },
        { title: "KONG", iso_639_1: "en", iso_3166_1: "GB" },
        { title: "Kong", iso_639_1: "fr", iso_3166_1: "FR" },
        { title: "Another name", iso_3166_1: "US" },
        { title: "キング・コング", iso_639_1: "ja", iso_3166_1: "JP" },
      ];
      const { adapter } = setup(() =>
        type === "MOVIE"
          ? { ...movie, alternative_titles: { titles: entries } }
          : { ...series, alternative_titles: { results: entries } },
      );
      const result =
        type === "MOVIE"
          ? await adapter.getMovie("254")
          : await adapter.getSeries("30991");
      const aliases = value(result.title.aliases);
      expect(aliases).toHaveLength(1);
      expect(aliases[0]).toMatchObject({
        name: "Kong",
        normalizedKey: "kong",
        languageCode: "en",
        countryCode: null,
        sourceType: "Working title",
        sourceVariants: [
          {
            name: "Kong",
            countryCode: "US",
            languageCode: "en",
            sourceType: "Working title",
          },
          {
            name: "KONG",
            countryCode: "GB",
            languageCode: "en",
            sourceType: null,
          },
        ],
      });
    },
  );

  it("keeps all regional access modes and the real TMDB watch link", async () => {
    const { adapter } = setup();
    const availability = value((await adapter.getMovie("254")).watchProviders);
    expect(availability.every((entry) => entry.watchUrl == null)).toBe(true);
    expect(
      availability.some(
        (entry) =>
          URL.parse(entry.sourceUrl ?? "")?.hostname === "www.themoviedb.org",
      ),
    ).toBe(true);
    expect(
      availability.map((entry) => [entry.regionCode, entry.accessType]),
    ).toEqual([
      ["US", "SUBSCRIPTION"],
      ["US", "RENT"],
      ["IN", "BUY"],
    ]);
    expect(availability[0]).toMatchObject({
      identity: { entity: "watch_provider", id: "8" },
      attribution: "JustWatch",
      sourceUrl: "https://www.themoviedb.org/movie/254/watch?locale=US",
    });
  });

  it("accepts incomplete details while keeping absent and failed sections explicit", async () => {
    const { adapter, logger } = setup(() => ({
      id: 7,
      title: "Unannounced",
      status: null,
      release_date: "",
      original_language: null,
      images: { status_code: 25 },
    }));
    const result = await adapter.getMovie("7");
    expect(result.title.metadata.status).toBe("UNKNOWN");
    expect(result.title.primaryReleaseDate.state).toBe("missing");
    expect(result.title.videos).toEqual({
      state: "missing",
      reason: "UNAVAILABLE",
    });
    expect(result.issues).toContainEqual(
      expect.objectContaining({ section: "images", code: "INVALID_RESPONSE" }),
    );
    expect(result.issues).toContainEqual(
      expect.objectContaining({ section: "videos", code: "MISSING_SECTION" }),
    );
    expect(logger.warn).toHaveBeenCalled();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain("test-secret");
  });

  it("retains primary artwork when the optional images section is unavailable", async () => {
    const { images: _images, ...withoutImages } = movie;
    const { adapter } = setup(() => withoutImages);
    const result = await adapter.getMovie("254");
    expect(value(result.title.media)).toHaveLength(2);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ section: "images", code: "MISSING_SECTION" }),
    );
  });

  it("excludes TMDB title wordmarks and preserves company logos", async () => {
    const { adapter } = setup(() => ({
      ...movie,
      images: {
        ...movie.images,
        logos: [{ file_path: "/wordmark.png", width: 800, height: 180 }],
      },
    }));
    const result = await adapter.getMovie("254");
    expect(
      value(result.title.media)?.map(({ providerAssetId }) => providerAssetId),
    ).not.toContain("/wordmark.png");
    expect(
      value(result.title.media)?.map(({ sourceType }) => sourceType),
    ).toContain("POSTER");
    expect(value(result.companies)?.[0]?.logoUrl).toBe(
      "https://image.tmdb.org/t/p/original/company.png",
    );
  });

  it("keeps pure normalization independent from HTTP, config and Prisma", () => {
    expect(normalizeTitle(movieSchema.parse(movie), instant).title.type).toBe(
      "MOVIE",
    );
  });

  it("accepts incomplete series without inventing runtimes, counts or seasons", async () => {
    const { adapter } = setup(() => ({
      id: 22,
      name: "A pilot",
      status: "Pilot",
      first_air_date: null,
      episode_run_time: [0],
      original_language: "und",
    }));
    const result = await adapter.getSeries("22");
    expect(result.title.metadata.status).toBe("UNKNOWN");
    expect(result.title.metadata.averageEpisodeRuntime.state).toBe("missing");
    expect(result.title.metadata.numberOfEpisodes.state).toBe("missing");
    expect(result.title.metadata.originalLanguageCode.state).toBe("missing");
    expect(result.seasons.state).toBe("missing");
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        section: "aggregate_credits",
        code: "MISSING_SECTION",
      }),
    );
  });

  it("retains valid direct credits if aggregate credits fail independently", async () => {
    const { adapter } = setup(() => ({
      ...series,
      aggregate_credits: { status_code: 25 },
    }));
    const result = await adapter.getSeries("30991");
    expect(value(result.credits).map((credit) => credit.job)).toEqual([
      "Series Director",
      "Creator",
    ]);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        section: "aggregate_credits",
        code: "INVALID_RESPONSE",
      }),
    );
  });
});

describe("TMDB people and supplementary requests", () => {
  it("fetches complete person details without truncating a biography", async () => {
    const { adapter } = setup((url) => {
      expect(url.pathname).toBe("/3/person/1");
      expect(url.searchParams.get("append_to_response")).toBe("images");
      return person;
    });
    const result = await adapter.getPerson("1");
    expect(value(result.biography)).toBe(person.biography.trim());
    expect(value(result.biography).length).toBeGreaterThan(360);
    expect(value(result.birthday)).toBe("1968-09-28");
    expect(result.deathday.state).toBe("missing");
    expect(value(result.media)[0]).toMatchObject({
      owner: { kind: "PERSON", identity: { id: "1" } },
      purpose: "PERSON_IMAGE",
      width: 400,
    });
  });

  it("only fetches the explicitly bounded number of people", async () => {
    const { adapter, fetch } = setup((url) =>
      url.pathname.startsWith("/3/person/") ? person : movie,
    );
    const result = await adapter.getMovie("254", { peopleLimit: 1 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.people[0]?.detailStatus).toBe("AVAILABLE");
    expect(
      result.people
        .slice(1)
        .every((entry) => entry.detailStatus === "NOT_REQUESTED"),
    ).toBe(true);
    await expect(
      adapter.getMovie("254", { peopleLimit: 11 }),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("preserves useful title data and reports failed person enrichment safely", async () => {
    const { adapter, logger } = setup((url) =>
      url.pathname.startsWith("/3/person/")
        ? new Response("private response", { status: 503 })
        : movie,
    );
    const result = await adapter.getMovie("254", { peopleLimit: 1 });
    expect(result.title.title).toBe("King Kong");
    expect(result.people[0]).toMatchObject({
      detailStatus: "UNAVAILABLE",
      biography: { state: "missing", reason: "UNAVAILABLE" },
    });
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        section: "person.details",
        code: "HTTP",
        identity: { provider: "TMDB", entity: "person", id: "1" },
      }),
    );
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(
      /private response|test-secret/,
    );
  });

  it("retains supplementary-response ID integrity", async () => {
    const { adapter } = setup((url) =>
      url.pathname.startsWith("/3/person/") ? { ...person, id: 99 } : movie,
    );
    const result = await adapter.getMovie("254", { peopleLimit: 1 });
    expect(result.people[0]?.identity.id).toBe("1");
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: "INVALID_RESPONSE" }),
    );
  });

  it("treats a blank optional season name as absent without losing the series", async () => {
    const { adapter } = setup(() => ({
      ...series,
      seasons: [{ ...series.seasons[1], name: "   \t " }],
    }));
    const result = await adapter.getSeries(String(series.id));
    expect(value(result.seasons)[0]).toMatchObject({
      seasonNumber: 1,
      name: null,
    });
  });

  it("keeps supplementary issue order independent of concurrent response timing", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>((input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/3/movie/254")
        return Promise.resolve(Response.json(movie));
      return new Promise((resolve) => {
        setTimeout(
          () => resolve(new Response(null, { status: 503 })),
          url.pathname.endsWith("/1") ? 100 : 1,
        );
      });
    });
    const adapter = createTmdbAdapter(
      {
        accessToken: "fixture-secret",
        http: { maxAttempts: 1, requestsPerSecond: 100 },
      },
      { fetch, now: () => new Date(instant), logger: { warn: vi.fn() } },
    );
    const pending = adapter.getMovie("254", { peopleLimit: 2 });
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(
      result.issues
        .filter((issue) => issue.section === "person.details")
        .map((issue) => issue.identity.id),
    ).toEqual(["1", "2"]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("caps person requests at ten and deduplicates repeated person references", async () => {
    vi.useFakeTimers();
    const { adapter, fetch } = setup((url) => {
      if (url.pathname.startsWith("/3/person/"))
        return { ...person, id: Number(url.pathname.split("/").at(-1)) };
      return {
        ...movie,
        credits: {
          cast: Array.from({ length: 25 }, (_, index) => ({
            id: index + 1,
            name: `Actor ${index + 1}`,
            character: "Character",
            order: index,
          })),
          crew: [{ id: 1, name: "Actor 1", job: "Director" }],
        },
      };
    });
    const result = adapter.getMovie("254", { peopleLimit: 10 });
    await vi.runAllTimersAsync();
    const candidate = await result;
    expect(fetch).toHaveBeenCalledTimes(11);
    expect(
      candidate.people.filter((entry) => entry.detailStatus === "AVAILABLE"),
    ).toHaveLength(10);
    expect(candidate.people).toHaveLength(25);
  });
});

describe("TMDB validation and transport failures", () => {
  it.each(["0", "-1", "01", "movie:254", "../../person/1", "2147483648"])(
    "rejects an invalid TMDB ID before HTTP: %s",
    async (id) => {
      const { adapter, fetch } = setup();
      await expect(adapter.getMovie(id)).rejects.toMatchObject({
        code: "INVALID_REQUEST",
      });
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it.each([
    { id: 254 },
    { ...movie, runtime: "long" },
    { ...movie, release_date: "2005" },
    { ...movie, id: 255 },
  ])("rejects malformed or mismatched core responses", async (payload) => {
    const { adapter } = setup(() => payload);
    await expect(adapter.getMovie("254")).rejects.toBeInstanceOf(
      ProviderHttpError,
    );
    await expect(adapter.getMovie("254")).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });
  it.each([401, 404, 429, 503])(
    "preserves typed HTTP failures: %i",
    async (status) => {
      const { adapter } = setup(
        () => new Response("sensitive provider error", { status }),
      );
      await expect(adapter.getMovie("254")).rejects.toMatchObject({
        code: "HTTP",
        status,
      });
    },
  );
  it("preserves provider scopes even when numeric IDs collide", async () => {
    const movieAdapter = setup().adapter;
    const seriesAdapter = setup(() => ({ ...series, id: 254 })).adapter;
    expect(
      providerIdentityKey((await movieAdapter.getMovie("254")).title.identity),
    ).toBe("TMDB:movie:254");
    expect(
      providerIdentityKey(
        (await seriesAdapter.getSeries("254")).title.identity,
      ),
    ).toBe("TMDB:series:254");
  });
  it("honors caller cancellation", async () => {
    const { adapter, fetch } = setup();
    await expect(
      adapter.getMovie("254", { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects malformed search and person payloads", async () => {
    const { adapter } = setup(() => ({
      page: 1,
      total_pages: 1,
      total_results: 1,
      results: [{ id: 1, title: 3 }],
    }));
    await expect(adapter.searchMovies({ query: "test" })).rejects.toMatchObject(
      { code: "INVALID_RESPONSE" },
    );
    await expect(adapter.getPerson("1")).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });
  it("caps the whole enrichment operation with a shared deadline", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    const adapter = createTmdbAdapter(
      {
        accessToken: "test",
        http: { timeoutMs: 120_000, totalTimeoutMs: 120_000, maxAttempts: 1 },
      },
      { fetch, logger: { warn: vi.fn() } },
    );
    const check = expect(adapter.getMovie("254")).rejects.toMatchObject({
      code: "TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(60_000);
    await check;
    expect(vi.getTimerCount()).toBe(0);
  });
});
