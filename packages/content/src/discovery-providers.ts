import { createTmdbAdapter } from "@townhawll/integrations/tmdb";
import { createIgdbAdapter } from "@townhawll/integrations/igdb";
import { createSteamAdapter } from "@townhawll/integrations/steam";
import type { TitleCandidate } from "@townhawll/integrations/contracts";
import type {
  TitleSearchPage,
  TitleDetailsCandidate,
} from "@townhawll/integrations/catalogue-candidates";
import type { GameDetailsCandidate } from "@townhawll/integrations/game-candidates";
import type { GameSupplementCandidate } from "@townhawll/integrations/game-supplements";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import {
  CatalogueDiscoveryError,
  discoverySummarySchema,
  type DiscoverySummary,
  type DiscoveryType,
} from "./discovery-contracts.ts";
import type { DuplicateLookupInput } from "./duplicates.ts";

type SearchTitle = TitleSearchPage["results"][number] | TitleCandidate;
export function summarizeProviderTitle(title: SearchTitle): DiscoverySummary {
  const provenance =
    "provenance" in title ? title.provenance : title.mappings[0];
  if (!provenance) throw new CatalogueDiscoveryError("PROVIDER_UNAVAILABLE");
  const media = Array.isArray(title.media)
    ? title.media
    : title.media.state === "known"
      ? title.media.value
      : [];
  const poster = media.find(
    (image) =>
      image.purpose === "POSTER" &&
      ["POSTER", "COVER"].includes(image.sourceType),
  );
  return discoverySummarySchema.parse({
    identity: title.identity,
    type: title.type,
    title: title.title,
    originalTitle:
      title.originalTitle.state === "known" ? title.originalTitle.value : null,
    description:
      title.overview.state === "known"
        ? title.overview.value.slice(0, 1200)
        : null,
    releaseDate: title.primaryReleaseDate,
    thumbnailUrl: poster ? providerPreviewImageUrl(poster) : null,
    gameCategory:
      "metadata" in title && title.type === "GAME"
        ? title.metadata.gameType
        : null,
    provenance,
  });
}

export function summaryDuplicateInput(
  summary: DiscoverySummary,
): DuplicateLookupInput {
  const known = <T>(value: T) => ({
    state: "known" as const,
    value,
    certainty: "PROVIDED" as const,
    evidence: [],
    provenance: summary.provenance,
  });
  return {
    canonical: { title: summary.title, type: summary.type },
    candidate: {
      title: {
        title: summary.title,
        originalTitle: summary.originalTitle
          ? known(summary.originalTitle)
          : { state: "missing", reason: "NOT_PROVIDED" },
        aliases: { state: "missing", reason: "NOT_REQUESTED" },
        primaryReleaseDate: summary.releaseDate,
        mappings: [summary.provenance],
      },
    },
  };
}

export interface DiscoveryProviders {
  search(
    type: DiscoveryType,
    query: string,
    page: number,
    signal?: AbortSignal,
  ): Promise<{ summaries: DiscoverySummary[]; nextPage: number | null }>;
  lookup(
    type: DiscoveryType,
    id: string,
    signal?: AbortSignal,
  ): Promise<DiscoverySummary | null>;
  details(
    summary: DiscoverySummary,
    signal?: AbortSignal,
  ): Promise<TitleDetailsCandidate | GameDetailsCandidate | null>;
  supplement(
    candidate: GameDetailsCandidate,
    signal?: AbortSignal,
  ): Promise<GameSupplementCandidate | undefined>;
}

// Process-local adapter reuse preserves bounded HTTP schedulers and Twitch token caching.
let tmdb: ReturnType<typeof createTmdbAdapter> | undefined;
let igdb: ReturnType<typeof createIgdbAdapter> | undefined;
let steam: ReturnType<typeof createSteamAdapter> | undefined;
export const cataloguePeopleProvider = {
  search: (query: string, page: number) =>
    (tmdb ??= createTmdbAdapter()).searchPeople({ query, page }),
  read: (id: string) => (tmdb ??= createTmdbAdapter()).getPerson(id),
};
export const catalogueArtworkProviders = {
  tmdb: (
    target: Parameters<ReturnType<typeof createTmdbAdapter>["getArtwork"]>[0],
  ) => (tmdb ??= createTmdbAdapter()).getArtwork(target),
  async igdb(id: string) {
    const game = await (igdb ??= createIgdbAdapter()).getGame(id, {
      includeCompletionTime: false,
    });
    const media = game?.title.media;
    return {
      images: media?.state === "known" ? media.value : [],
      partial: false,
    };
  },
};

export const providerDiscovery: DiscoveryProviders = {
  async search(type, query, page, signal) {
    if (type === "GAME") {
      const result = await (igdb ??= createIgdbAdapter()).searchGames({
        query,
        offset: (page - 1) * 20,
        limit: 20,
        ...(signal ? { signal } : {}),
      });
      return {
        summaries: result.results.map(summarizeProviderTitle),
        nextPage:
          result.nextOffset === null || page >= 500
            ? null
            : result.nextOffset / 20 + 1,
      };
    }
    const adapter = (tmdb ??= createTmdbAdapter());
    const result = await (
      type === "MOVIE" ? adapter.searchMovies : adapter.searchSeries
    )({ query, page, ...(signal ? { signal } : {}) });
    return {
      summaries: result.results.map(summarizeProviderTitle),
      nextPage: page < Math.min(500, result.totalPages) ? page + 1 : null,
    };
  },
  async lookup(type, id, signal) {
    const result =
      type === "GAME"
        ? await (igdb ??= createIgdbAdapter()).getGameSummary(id, signal)
        : await (
            type === "MOVIE"
              ? (tmdb ??= createTmdbAdapter()).getMovieSummary
              : (tmdb ??= createTmdbAdapter()).getSeriesSummary
          )(id, signal);
    return result ? summarizeProviderTitle(result) : null;
  },
  details(summary, signal) {
    if (summary.type === "GAME")
      return (igdb ??= createIgdbAdapter()).getGame(summary.identity.id, {
        ...(signal ? { signal } : {}),
      });
    const adapter = (tmdb ??= createTmdbAdapter());
    return (summary.type === "MOVIE" ? adapter.getMovie : adapter.getSeries)(
      summary.identity.id,
      {
        peopleLimit: 3,
        seasonRuntimes: summary.type === "SERIES",
        ...(signal ? { signal } : {}),
      },
    );
  },
  async supplement(candidate, signal) {
    const result = await (steam ??= createSteamAdapter()).enrichGame(
      candidate,
      { ...(signal ? { signal } : {}) },
    );
    return result.supplementary.state === "known"
      ? result.supplementary.value
      : undefined;
  },
};
