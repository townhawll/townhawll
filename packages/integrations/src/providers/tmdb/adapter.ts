import { z } from "zod";
import { createLogger } from "@townhawll/observability/logger";
import { validateNormalizationPolicy } from "../../normalization/ratings.ts";
import { candidateFieldSchema, mediaCandidateSchema } from "../../contracts.ts";
import {
  recommendCatalogueMedia,
  validateSelectionPolicy,
  type SelectionPolicy,
} from "../../selection/index.ts";

import {
  personCandidateSchema,
  titleDetailsCandidateSchema,
  titleSearchPageSchema,
  type PersonCandidate,
  type TitleDetailsCandidate,
} from "../../catalogue-candidates.ts";
import {
  ProviderHttpError,
  validateProviderResponse,
} from "../../http/index.ts";
import {
  normalizeMovieSearch,
  normalizeSeriesSearch,
  normalizeTitle,
} from "./normalize.ts";
import { normalizePerson, personReference } from "./people.ts";
import { normalizeImages } from "./media.ts";
import { addSeasonRuntimes } from "./season-runtimes.ts";
import {
  assertResponseId,
  createTmdbClient,
  detailInputSchema,
  externalIdSchema,
  movieSearchInputSchema,
  personInputSchema,
  personSearchInputSchema,
  seriesSearchInputSchema,
  validateInput,
  type MovieSearchInput,
  type SeriesSearchInput,
  type TmdbClientOptions,
  type TmdbDetailOptions,
  type TmdbPersonOptions,
  type PersonSearchInput,
} from "./client.ts";
import {
  movieSchema,
  movieSearchSchema,
  imagesSchema,
  idSchema,
  personSchema,
  personSearchSchema,
  seasonEpisodesSchema,
  seriesSchema,
  seriesSearchSchema,
} from "./schemas.ts";
import { missing, provenance, section, tmdbIdentity } from "./values.ts";

const movieAppend =
  "credits,keywords,alternative_titles,images,videos,release_dates,watch/providers";
const seriesAppend =
  "credits,aggregate_credits,keywords,alternative_titles,images,videos,content_ratings,watch/providers";

export function createTmdbAdapter(
  options: TmdbClientOptions & { selection?: SelectionPolicy } = {},
  dependencies: {
    fetch?: typeof globalThis.fetch;
    now?: () => Date;
    logger?: Pick<ReturnType<typeof createLogger>, "warn">;
  } = {},
) {
  const normalization = validateNormalizationPolicy(options.normalization);
  const selection = validateSelectionPolicy(options.selection);
  const client = createTmdbClient(options, dependencies.fetch);
  const now = dependencies.now ?? (() => new Date());
  const logger = dependencies.logger ?? createLogger("integrations.tmdb");

  function report(issues: TitleDetailsCandidate["issues"]) {
    for (const issue of issues)
      logger.warn(
        {
          event: "provider.section_unavailable",
          provider: "TMDB",
          section: issue.section,
          providerEntity: issue.identity.entity,
          providerEntityId: issue.identity.id,
          code: issue.code,
        },
        "TMDB supplementary data unavailable.",
      );
  }

  async function getCollectionName(id: string) {
    validateInput(externalIdSchema, id);
    const row = await client.request(
      `collection/${id}`,
      new URLSearchParams({ language: "en-US" }),
      z.object({
        id: z.number().int().positive(),
        name: z.string().trim().min(1),
      }),
    );
    assertResponseId(id, row.id);
    return row.name;
  }
  async function searchCollections(query: string) {
    const name = validateInput(z.string().trim().min(2).max(100), query);
    const result = await client.request(
      "search/collection",
      new URLSearchParams({ query: name, language: "en-US" }),
      z.object({
        results: z
          .array(
            z.object({
              id: z.number().int().positive(),
              name: z.string().trim().min(1),
            }),
          )
          .max(100),
      }),
    );
    return result.results.slice(0, 10).map((row) => ({
      identity: {
        provider: "TMDB",
        entity: "collection",
        id: String(row.id),
      } as const,
      name: row.name,
    }));
  }
  async function collectionMembers(id: string) {
    validateInput(externalIdSchema, id);
    const collection = await client.request(
      `collection/${id}`,
      new URLSearchParams({ language: "en-US" }),
      z.object({
        id: z.number().int(),
        parts: z
          .array(
            z.object({
              id: z.number().int().positive(),
              title: z.string().trim().min(1),
            }),
          )
          .max(5000),
      }),
    );
    assertResponseId(id, collection.id);
    return collection.parts
      .slice(0, 100)
      .map((part) => ({ id: String(part.id), name: part.title }));
  }

  async function searchMovies(input: MovieSearchInput) {
    const values = validateInput(movieSearchInputSchema, input);
    const params = new URLSearchParams({
      query: values.query,
      page: String(values.page),
      language: values.language,
      include_adult: String(values.includeAdult),
    });
    if (values.region) params.set("region", values.region);
    if (values.year) params.set("year", String(values.year));
    if (values.primaryReleaseYear)
      params.set("primary_release_year", String(values.primaryReleaseYear));
    const raw = await client.request(
      "search/movie",
      params,
      movieSearchSchema,
      values.signal,
    );
    return validateProviderResponse(
      "TMDB",
      titleSearchPageSchema,
      normalizeMovieSearch(raw, now().toISOString()),
    );
  }
  async function searchSeries(input: SeriesSearchInput) {
    const values = validateInput(seriesSearchInputSchema, input);
    const params = new URLSearchParams({
      query: values.query,
      page: String(values.page),
      language: values.language,
      include_adult: String(values.includeAdult),
    });
    if (values.year) params.set("year", String(values.year));
    if (values.firstAirDateYear)
      params.set("first_air_date_year", String(values.firstAirDateYear));
    const raw = await client.request(
      "search/tv",
      params,
      seriesSearchSchema,
      values.signal,
    );
    return validateProviderResponse(
      "TMDB",
      titleSearchPageSchema,
      normalizeSeriesSearch(raw, now().toISOString()),
    );
  }

  /** Identity lookup without append-to-response, credits, people or media enrichment. */
  async function getMovieSummary(id: string, signal?: AbortSignal) {
    validateInput(externalIdSchema, id);
    const raw = await client.request(
      `movie/${id}`,
      new URLSearchParams({ language: "en-US" }),
      movieSearchSchema.shape.results.element,
      signal,
    );
    assertResponseId(id, raw.id);
    return normalizeMovieSearch(
      { page: 1, total_pages: 1, total_results: 1, results: [raw] },
      now().toISOString(),
    ).results[0]!;
  }
  async function getSeriesSummary(id: string, signal?: AbortSignal) {
    validateInput(externalIdSchema, id);
    const raw = await client.request(
      `tv/${id}`,
      new URLSearchParams({ language: "en-US" }),
      seriesSearchSchema.shape.results.element,
      signal,
    );
    assertResponseId(id, raw.id);
    return normalizeSeriesSearch(
      { page: 1, total_pages: 1, total_results: 1, results: [raw] },
      now().toISOString(),
    ).results[0]!;
  }
  function detailParams(values: TmdbPersonOptions, append: string) {
    const params = new URLSearchParams({ append_to_response: append });
    if (values.language) params.set("language", values.language);
    if (values.imageLanguages)
      params.set(
        "include_image_language",
        [...new Set(values.imageLanguages)].join(","),
      );
    return params;
  }
  async function fetchPerson(id: string, values: TmdbPersonOptions) {
    const raw = await client.request(
      `person/${id}`,
      detailParams(
        values,
        values.careerCredits ? "images,combined_credits" : "images",
      ),
      personSchema,
      values.signal,
    );
    assertResponseId(id, raw.id);
    return normalizePerson(raw, now().toISOString());
  }
  async function getPerson(
    id: string,
    input: TmdbPersonOptions = {},
  ): Promise<PersonCandidate> {
    validateInput(externalIdSchema, id);
    const values = validateInput(personInputSchema, input);
    const result = await fetchPerson(id, values);
    report(result.issues);
    return validateProviderResponse(
      "TMDB",
      personCandidateSchema,
      result.person,
    );
  }

  async function searchPeople(input: PersonSearchInput) {
    const values = validateInput(personSearchInputSchema, input);
    const result = await client.request(
      "search/person",
      new URLSearchParams({
        query: values.query,
        page: String(values.page),
        language: values.language,
        include_adult: String(values.includeAdult),
      }),
      personSearchSchema,
      values.signal,
    );
    if (result.page !== values.page)
      throw new ProviderHttpError("TMDB", "INVALID_RESPONSE");
    const at = now().toISOString();
    return {
      people: validateProviderResponse(
        "TMDB",
        z.array(personCandidateSchema),
        result.results.map((row) => personReference(row, at)),
      ),
      nextPage:
        result.page < Math.min(result.total_pages, 500)
          ? result.page + 1
          : null,
    };
  }

  async function getArtwork(
    target:
      | { entity: "movie" | "series" | "person"; id: string }
      | {
          entity: "season";
          id: string;
          seriesId: string;
          seasonNumber: number;
        },
  ) {
    const id = validateInput(externalIdSchema, target.id);
    const path =
      target.entity === "season"
        ? `tv/${validateInput(externalIdSchema, target.seriesId)}/season/${validateInput(z.int().nonnegative(), target.seasonNumber)}`
        : `${target.entity === "series" ? "tv" : target.entity}/${id}`;
    const raw = await client.request(
      path,
      new URLSearchParams({ append_to_response: "images" }),
      z.object({
        id: idSchema,
        poster_path: movieSchema.shape.poster_path,
        backdrop_path: movieSchema.shape.backdrop_path,
        profile_path: personSchema.shape.profile_path,
        images: z.unknown(),
      }),
    );
    assertResponseId(id, raw.id);
    const identity = tmdbIdentity(target.entity, id);
    const source = provenance(identity, now().toISOString());
    const context: Parameters<typeof section>[3] = {
      provenance: source,
      issues: [],
    };
    const images = section(imagesSchema, raw.images, "images", context);
    report(context.issues);
    const normalized = validateProviderResponse(
      "TMDB",
      candidateFieldSchema(z.array(mediaCandidateSchema)),
      normalizeImages(
        images,
        {
          kind:
            target.entity === "season"
              ? "SEASON"
              : target.entity === "person"
                ? "PERSON"
                : "TITLE",
          identity,
        },
        source,
        {
          poster: raw.poster_path,
          backdrop: raw.backdrop_path,
          profile: raw.profile_path,
        },
      ),
    );
    return {
      images: normalized.state === "known" ? normalized.value : [],
      partial: !!context.issues.length,
    };
  }

  async function details(
    kind: "movie" | "tv",
    id: string,
    input: TmdbDetailOptions,
  ): Promise<TitleDetailsCandidate> {
    validateInput(externalIdSchema, id);
    const values = validateInput(detailInputSchema, input);
    // Includes all supplementary requests; each HTTP request retains its smaller budget.
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), 60_000);
    const signal = AbortSignal.any([
      deadline.signal,
      ...(values.signal ? [values.signal] : []),
    ]);
    try {
      const params = detailParams(
        values,
        kind === "movie" ? movieAppend : seriesAppend,
      );
      const raw =
        kind === "movie"
          ? await client.request(`movie/${id}`, params, movieSchema, signal)
          : await client.request(`tv/${id}`, params, seriesSchema, signal);
      assertResponseId(id, raw.id);
      const candidate = normalizeTitle(raw, now().toISOString(), normalization);
      const seasonSignal = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
      const runtimes = values.seasonRuntimes
        ? addSeasonRuntimes(candidate, async (season) => {
            try {
              const detail = await client.request(
                `tv/${id}/season/${season.seasonNumber}`,
                new URLSearchParams(
                  values.language ? { language: values.language } : {},
                ),
                seasonEpisodesSchema,
                seasonSignal,
              );
              assertResponseId(season.identity.id, detail.id);
              return detail;
            } catch (error) {
              if (signal.aborted || !(error instanceof ProviderHttpError))
                throw error;
              return null;
            }
          })
        : undefined;
      const people = Promise.all(
        candidate.people.slice(0, values.peopleLimit).map(
          async (
            reference,
          ): Promise<{
            person: PersonCandidate;
            issues: TitleDetailsCandidate["issues"];
          }> => {
            try {
              const result = await fetchPerson(reference.identity.id, {
                ...(values.language ? { language: values.language } : {}),
                ...(values.imageLanguages
                  ? { imageLanguages: values.imageLanguages }
                  : {}),
                signal,
              });
              return {
                person: {
                  ...result.person,
                  media:
                    result.person.media.state === "known"
                      ? result.person.media
                      : reference.media,
                },
                issues: result.issues,
              };
            } catch (error) {
              if (signal.aborted) throw error;
              if (!(error instanceof ProviderHttpError)) throw error;
              if (
                error.code === "CANCELLED" ||
                error.code === "INVALID_REQUEST"
              )
                throw error;
              return {
                person: {
                  ...reference,
                  detailStatus: "UNAVAILABLE",
                  biography: missing("UNAVAILABLE"),
                  birthday: missing("UNAVAILABLE"),
                  deathday: missing("UNAVAILABLE"),
                  placeOfBirth: missing("UNAVAILABLE"),
                },
                issues: [
                  {
                    section: "person.details",
                    code: error.code,
                    identity: reference.identity,
                  },
                ],
              };
            }
          },
        ),
      );
      const [enriched] = await Promise.all([people, runtimes]);
      // Promise.all preserves reference order; network completion order must not reorder diagnostics.
      candidate.issues.push(...enriched.flatMap((result) => result.issues));
      const enrichedPeople = new Map(
        enriched.map(({ person }) => [person.identity.id, person]),
      );
      candidate.people = candidate.people.map(
        (person) => enrichedPeople.get(person.identity.id) ?? person,
      );
      report(candidate.issues);
      return validateProviderResponse("TMDB", titleDetailsCandidateSchema, {
        ...candidate,
        recommendations: recommendCatalogueMedia(candidate, {
          policy: selection,
        }),
      });
    } catch (error) {
      if (values.signal?.aborted)
        throw new ProviderHttpError("TMDB", "CANCELLED");
      if (deadline.signal.aborted)
        throw new ProviderHttpError("TMDB", "TIMEOUT");
      throw error;
    } finally {
      clearTimeout(timer);
      deadline.abort();
    }
  }

  async function getMovie(id: string, input: TmdbDetailOptions = {}) {
    const result = await details("movie", id, input);
    if (result.title.type !== "MOVIE")
      throw new ProviderHttpError("TMDB", "INVALID_RESPONSE");
    return { ...result, title: result.title };
  }
  async function getSeries(id: string, input: TmdbDetailOptions = {}) {
    const result = await details("tv", id, input);
    if (result.title.type !== "SERIES")
      throw new ProviderHttpError("TMDB", "INVALID_RESPONSE");
    return { ...result, title: result.title };
  }
  return {
    getCollectionName,
    searchCollections,
    collectionMembers,
    searchMovies,
    searchSeries,
    getMovieSummary,
    getSeriesSummary,
    getMovie,
    getSeries,
    getPerson,
    searchPeople,
    getArtwork,
  };
}

export type TmdbAdapter = ReturnType<typeof createTmdbAdapter>;
