import { EMPTY_SEARCH_RESULTS, filterSearchBundle } from "./search-helpers";
import type { SearchFilter, SearchResultsBundle } from "./search-types";

const DEV_SEARCH_BUNDLE: SearchResultsBundle = {
  collections: [
    {
      collageUrls: [
        "/brand/townhawll-logo-mark.png",
        "/brand/townhawll-logo-mark.png",
      ],
      creatorName: "Alex Mercer",
      creatorUsername: "alex",
      id: "col-1",
      itemCount: 14,
      kind: "collection",
      name: "Essential Dark Fantasy Worlds",
    },
    {
      creatorName: "Maya Lin",
      id: "col-2",
      itemCount: 8,
      kind: "collection",
      name: "Atmospheric Sci-Fi Cinema & Slow-Burn Series Favorites",
    },
  ],
  people: [
    {
      id: "per-1",
      kind: "person",
      name: "Denis Villeneuve",
      role: "Director, Screenwriter",
    },
    {
      id: "per-2",
      kind: "person",
      name: "Hidetaka Miyazaki",
      role: "Game Director, Designer",
    },
    {
      id: "per-3",
      kind: "person",
      name: "Christopher Nolan — Feature Film Director & Producer",
      role: "Director, Producer",
    },
  ],
  titles: [
    {
      id: "t-game-1",
      item: {
        id: "s-game-1",
        kind: "GAME",
        releaseYear: 2022,
        slug: "elden-ring",
        title: "Elden Ring",
      },
      kind: "title",
    },
    {
      id: "t-game-2",
      item: {
        id: "s-game-2",
        kind: "GAME",
        releaseYear: 2023,
        slug: "baldurs-gate-3",
        title: "Baldur's Gate 3",
      },
      kind: "title",
    },
    {
      id: "t-game-3",
      item: {
        id: "s-game-3",
        kind: "GAME",
        releaseYear: 2023,
        slug: "alan-wake-2",
        title: "Alan Wake 2",
      },
      kind: "title",
    },
    {
      id: "t-game-4",
      item: {
        id: "s-game-4",
        kind: "GAME",
        releaseYear: 2020,
        slug: "hades",
        title: "Hades",
      },
      kind: "title",
    },
    {
      id: "t-movie-1",
      item: {
        id: "s-movie-1",
        kind: "MOVIE",
        releaseYear: 2024,
        slug: "dune-part-two",
        title: "Dune: Part Two",
      },
      kind: "title",
    },
    {
      id: "t-movie-2",
      item: {
        id: "s-movie-2",
        kind: "MOVIE",
        releaseYear: 2023,
        slug: "oppenheimer",
        title: "Oppenheimer",
      },
      kind: "title",
    },
    {
      id: "t-series-1",
      item: {
        id: "s-series-1",
        kind: "SERIES",
        releaseYear: 2022,
        slug: "severance",
        title: "Severance",
      },
      kind: "title",
    },
    {
      id: "t-series-2",
      item: {
        id: "s-series-2",
        kind: "SERIES",
        releaseYear: 2024,
        slug: "shogun",
        title: "Shogun",
      },
      kind: "title",
    },
  ],
  users: [
    {
      displayName: "Alex Mercer",
      id: "u-1",
      kind: "user",
      username: "alex",
    },
    {
      displayName: "Elena Vance",
      id: "u-2",
      kind: "user",
      username: "elena_v",
    },
  ],
};

export function getDevSearchResults(
  query: string,
  filter: SearchFilter,
): SearchResultsBundle {
  if (process.env.NODE_ENV === "production") return EMPTY_SEARCH_RESULTS;
  return filterSearchBundle(DEV_SEARCH_BUNDLE, query, filter);
}

export async function runDevSearchQuery(
  query: string,
  filter: SearchFilter,
  signal: AbortSignal,
): Promise<SearchResultsBundle> {
  if (process.env.NODE_ENV === "production") return EMPTY_SEARCH_RESULTS;

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, 100);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });

  return getDevSearchResults(query, filter);
}
