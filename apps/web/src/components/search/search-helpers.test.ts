import { expect, test } from "vitest";

import {
  buildGroupedSearchResults,
  buildSearchHref,
  DEV_SUPPORTED_FILTERS,
  filterSearchBundle,
  getAvailableSearchFilters,
  getSearchResultHref,
  parseSearchFilter,
  PRODUCTION_SUPPORTED_FILTERS,
} from "./search-helpers";
import type { SearchResultsBundle } from "./search-types";

const SAMPLE_BUNDLE: SearchResultsBundle = {
  collections: [
    {
      creatorName: "Alex",
      id: "col-1",
      itemCount: 12,
      kind: "collection",
      name: "Essential Dark Fantasy",
    },
  ],
  people: [
    {
      id: "per-1",
      kind: "person",
      name: "Denis Villeneuve",
      role: "Director",
    },
  ],
  titles: [
    {
      id: "t-1",
      item: {
        id: "1",
        kind: "GAME",
        releaseYear: 2022,
        slug: "elden-ring",
        title: "Elden Ring",
      },
      kind: "title",
    },
    {
      id: "t-2",
      item: {
        id: "2",
        kind: "MOVIE",
        releaseYear: 2024,
        slug: "dune-part-two",
        title: "Dune: Part Two",
      },
      kind: "title",
    },
    {
      id: "t-3",
      item: {
        id: "3",
        kind: "SERIES",
        releaseYear: 2022,
        slug: "severance",
        title: "Severance",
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
  ],
};

test("exposes only supported filters in production vs all filters when enabled", () => {
  expect(
    getAvailableSearchFilters(PRODUCTION_SUPPORTED_FILTERS).map((f) => f.value),
  ).toStrictEqual(["all", "games", "screen"]);

  expect(
    getAvailableSearchFilters(DEV_SUPPORTED_FILTERS).map((f) => f.value),
  ).toStrictEqual(["all", "games", "screen", "people", "users", "collections"]);
});

test("parses supported search filters and rejects unsupported ones", () => {
  expect(parseSearchFilter("people", PRODUCTION_SUPPORTED_FILTERS)).toBe("all");
  expect(parseSearchFilter("people", DEV_SUPPORTED_FILTERS)).toBe("people");
  expect(parseSearchFilter("USERS", DEV_SUPPORTED_FILTERS)).toBe("users");
  expect(parseSearchFilter("collections", DEV_SUPPORTED_FILTERS)).toBe(
    "collections",
  );
  expect(parseSearchFilter("unknown", DEV_SUPPORTED_FILTERS)).toBe("all");
});

test("builds canonical result links without exposing missing routes", () => {
  expect(getSearchResultHref(SAMPLE_BUNDLE.titles[0]!)).toBe(
    "/games/elden-ring",
  );
  expect(getSearchResultHref(SAMPLE_BUNDLE.titles[1]!)).toBe(
    "/screen/dune-part-two",
  );
  expect(getSearchResultHref(SAMPLE_BUNDLE.users[0]!)).toBe("/u/alex");
  expect(getSearchResultHref(SAMPLE_BUNDLE.people[0]!)).toBeNull();
  expect(getSearchResultHref(SAMPLE_BUNDLE.collections[0]!)).toBeNull();
});

test("builds clean /search URLs omitting empty query and default filter", () => {
  expect(buildSearchHref("")).toBe("/search");
  expect(buildSearchHref("  elden ring  ")).toBe("/search?q=elden+ring");
  expect(buildSearchHref("dune", "screen")).toBe("/search?q=dune&type=screen");
  expect(buildSearchHref("alex", "users")).toBe("/search?q=alex&type=users");
  expect(buildSearchHref("dune", "games", "games")).toBe("/search?q=dune");
  expect(buildSearchHref("dune", "all", "games")).toBe(
    "/search?q=dune&type=all",
  );
  expect(buildSearchHref("dune", "games", "games")).toBe("/search?q=dune");
  expect(buildSearchHref("dune", "all", "games")).toBe(
    "/search?q=dune&type=all",
  );
});

test("filters multi-entity bundle and groups results with per-group limits", () => {
  const allMatched = filterSearchBundle(SAMPLE_BUNDLE, "e", "all");
  expect(allMatched.titles).toHaveLength(3);
  expect(allMatched.people).toHaveLength(1);
  expect(allMatched.users).toHaveLength(1);
  expect(allMatched.collections).toHaveLength(1);

  const grouped = buildGroupedSearchResults(allMatched, "all", {
    perGroupLimit: 2,
  });
  expect(grouped.map((g) => g.key)).toStrictEqual([
    "titles",
    "people",
    "users",
    "collections",
  ]);
  expect(grouped[0]?.items).toHaveLength(2);

  const usersOnly = filterSearchBundle(SAMPLE_BUNDLE, "alex", "users");
  expect(usersOnly.users).toHaveLength(1);
  expect(usersOnly.titles).toHaveLength(0);
});
