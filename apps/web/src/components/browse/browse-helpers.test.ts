import { expect, test } from "vitest";

import {
  buildBrowseHref,
  countActiveBrowseFilters,
  createDefaultBrowseFilters,
  encodeCategoryFilterValue,
  filterAndSortBrowseRecords,
  getBrowseFilterApplicability,
  getFranchiseDestinationHref,
  groupCategoriesAlphabetically,
  parseBrowseSearchParams,
  parseCategoryFilterValue,
  removeAppliedBrowseChip,
  sanitizeBrowseFiltersForScope,
} from "./browse-helpers";
import type {
  BrowseCategoryDirectoryItem,
  BrowseTitleRecord,
} from "./browse-types";

test("separates game, screen, and mixed filter applicability strictly", () => {
  const games = getBrowseFilterApplicability(["GAME"]);
  expect(games.scope).toBe("games");
  expect(games.showGameFilters).toBe(true);
  expect(games.showScreenFilters).toBe(false);
  expect(games.showMovieRuntimeFilter).toBe(false);
  expect(games.showSeriesStatusFilter).toBe(false);

  const movies = getBrowseFilterApplicability(["MOVIE"]);
  expect(movies.scope).toBe("screen");
  expect(movies.showGameFilters).toBe(false);
  expect(movies.showScreenFilters).toBe(true);
  expect(movies.showMovieRuntimeFilter).toBe(true);
  expect(movies.showSeriesStatusFilter).toBe(false);

  const mixed = getBrowseFilterApplicability(["GAME", "MOVIE"]);
  expect(mixed.scope).toBe("mixed");
  expect(mixed.showGameFilters).toBe(false);
  expect(mixed.showScreenFilters).toBe(false);
});

test("sanitizes incompatible filters when content type scope changes", () => {
  const dirty = createDefaultBrowseFilters({
    animeOnly: true,
    countries: ["jp"],
    genres: ["action"],
    platforms: ["pc"],
    runtimeBucket: "over-140",
    types: ["GAME"],
  });

  const sanitizedGame = sanitizeBrowseFiltersForScope(dirty);
  expect(sanitizedGame.platforms).toStrictEqual(["pc"]);
  expect(sanitizedGame.animeOnly).toBe(false);
  expect(sanitizedGame.countries).toStrictEqual([]);
  expect(sanitizedGame.runtimeBucket).toBeNull();
  expect(sanitizedGame.genres).toStrictEqual(["action"]);
});

test("round-trips browse filters through URL query parameters and removes chips", () => {
  const initial = createDefaultBrowseFilters({
    categories: [encodeCategoryFilterValue("THEME", "cyberpunk")],
    decades: ["2020s"],
    genres: ["rpg"],
    page: 2,
    platforms: ["pc", "ps5"],
    sort: "title-asc",
    types: ["GAME"],
  });

  const href = buildBrowseHref(initial);
  expect(href).toContain("/browse?");
  expect(href).toContain("type=game");
  expect(href).toContain("category=THEME%3Acyberpunk");
  expect(href).toContain("platform=pc%2Cps5");
  expect(href).toContain("page=2");

  const parsed = parseBrowseSearchParams({
    category: "THEME:cyberpunk",
    decade: "2020s",
    genre: "rpg",
    page: "2",
    platform: "pc,ps5",
    sort: "title-asc",
    type: "game",
  });
  expect(parsed).toStrictEqual(initial);
  expect(countActiveBrowseFilters(parsed)).toBe(6);

  const removed = removeAppliedBrowseChip(parsed, {
    groupLabel: "Platform",
    key: "platform",
    label: "PC",
    value: "pc",
  });
  expect(removed.platforms).toStrictEqual(["ps5"]);
  expect(removed.page).toBe(1);
});

test("preserves KeywordType distinction when encoding/decoding category filters", () => {
  const themeVal = encodeCategoryFilterValue("THEME", "survival");
  const tagVal = encodeCategoryFilterValue("TAG", "survival");

  expect(themeVal).not.toBe(tagVal);
  expect(parseCategoryFilterValue(themeVal)).toStrictEqual({
    keywordType: "THEME",
    slug: "survival",
  });
  expect(parseCategoryFilterValue(tagVal)).toStrictEqual({
    keywordType: "TAG",
    slug: "survival",
  });
});

test("groups categories alphabetically with # bucket before A-Z", () => {
  const categories: BrowseCategoryDirectoryItem[] = [
    { id: "1", keywordType: "THEME", name: "Time Loop", slug: "time-loop" },
    {
      id: "2",
      keywordType: "TAG",
      name: "2D Platformer",
      slug: "2d-platformer",
    },
    { id: "3", keywordType: "KEYWORD", name: "Anthology", slug: "anthology" },
  ];

  const groups = groupCategoriesAlphabetically(categories);
  expect(groups.map((g) => g.letter)).toStrictEqual(["#", "A", "T"]);
});

test("resolves franchise links safely to canonical destination or /browse filter", () => {
  expect(
    getFranchiseDestinationHref({
      href: "/franchises/dune",
      id: "f1",
      slug: "dune",
    }),
  ).toBe("/franchises/dune");
  expect(
    getFranchiseDestinationHref({ href: null, id: "f2", slug: "elden-ring" }),
  ).toBe("/browse?franchise=elden-ring");
});

test("filters and sorts browse records accurately", () => {
  const records: BrowseTitleRecord[] = [
    {
      categories: ["THEME:dark-fantasy"],
      countries: [],
      createdAtOrder: 1,
      developers: ["fromsoftware"],
      franchises: ["elden-ring"],
      gameModes: ["SINGLE_PLAYER"],
      gameType: "MAIN_GAME",
      genres: ["rpg"],
      isAnime: false,
      item: {
        id: "1",
        kind: "GAME",
        releaseYear: 2022,
        slug: "elden-ring",
        title: "Elden Ring",
      },
      languages: ["en"],
      platforms: ["pc"],
      publishers: [],
      releaseStatus: "RELEASED",
      watchProviders: [],
    },
    {
      categories: ["THEME:space-opera"],
      countries: ["us"],
      createdAtOrder: 2,
      developers: [],
      franchises: ["dune"],
      gameModes: [],
      genres: ["sci-fi"],
      isAnime: false,
      item: {
        id: "2",
        kind: "MOVIE",
        releaseYear: 2024,
        slug: "dune-2",
        title: "Dune: Part Two",
      },
      languages: ["en"],
      platforms: [],
      publishers: [],
      releaseStatus: "RELEASED",
      runtimeMinutes: 166,
      watchProviders: ["max"],
    },
  ];

  const onlyGames = filterAndSortBrowseRecords(
    records,
    createDefaultBrowseFilters({ types: ["GAME"], genres: ["rpg"] }),
  );
  expect(onlyGames.totalCount).toBe(1);
  expect(onlyGames.items[0]?.item.slug).toBe("elden-ring");

  const longMovies = filterAndSortBrowseRecords(
    records,
    createDefaultBrowseFilters({ types: ["MOVIE"], runtimeBucket: "over-140" }),
  );
  expect(longMovies.totalCount).toBe(1);
  expect(longMovies.items[0]?.item.slug).toBe("dune-2");
});

test("preserves explicit type=all when clearing a saved content-type default", () => {
  expect(buildBrowseHref({ types: ["GAME"] }, "/browse", ["GAME"])).toBe(
    "/browse",
  );
  expect(buildBrowseHref({ types: [] }, "/browse", ["GAME"])).toBe(
    "/browse?type=all",
  );
  expect(
    buildBrowseHref({ genres: ["rpg"], types: [] }, "/browse", [
      "MOVIE",
      "SERIES",
    ]),
  ).toBe("/browse?type=all&genre=rpg");
});
