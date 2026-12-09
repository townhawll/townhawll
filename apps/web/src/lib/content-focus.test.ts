import { expect, test } from "vitest";

import { PRODUCTION_SUPPORTED_FILTERS } from "../components/search/search-helpers";
import {
  buildDirectoryBrowseHref,
  buildDirectoryHref,
  getBrowseTypesForDirectoryFilter,
  getDefaultBrowseTypes,
  getDefaultDirectoryContentFilter,
  getDefaultSearchFilter,
  matchesDirectoryContentFilter,
  resolveInitialBrowseSearchParams,
  resolveInitialDirectoryFilter,
  resolveInitialHomeFocus,
  resolveInitialSearchFilter,
} from "./content-focus";

test("maps authenticated ContentFocus defaults accurately and defaults visitors to All", () => {
  expect(getDefaultSearchFilter(null)).toBe("all");
  expect(getDefaultSearchFilter("BOTH")).toBe("all");
  expect(getDefaultSearchFilter("GAMES")).toBe("games");
  expect(getDefaultSearchFilter("SCREEN")).toBe("screen");

  expect(getDefaultBrowseTypes(null)).toStrictEqual([]);
  expect(getDefaultBrowseTypes("BOTH")).toStrictEqual([]);
  expect(getDefaultBrowseTypes("GAMES")).toStrictEqual(["GAME"]);
  expect(getDefaultBrowseTypes("SCREEN")).toStrictEqual(["MOVIE", "SERIES"]);

  expect(getDefaultDirectoryContentFilter(null)).toBe("ALL");
  expect(getDefaultDirectoryContentFilter("GAMES")).toBe("GAME");
  expect(getDefaultDirectoryContentFilter("SCREEN")).toBe("SCREEN");
});

test("explicit URL selections override saved ContentFocus preferences across interfaces", () => {
  // Home
  expect(resolveInitialHomeFocus(undefined, "GAMES")).toBe("games");
  expect(resolveInitialHomeFocus("all", "GAMES")).toBe("all");
  expect(resolveInitialHomeFocus("screen", "GAMES")).toBe("screen");

  // Search (including explicit all & non-title entity filters)
  expect(resolveInitialSearchFilter(undefined, "GAMES")).toBe("games");
  expect(resolveInitialSearchFilter("all", "GAMES")).toBe("all");
  expect(
    resolveInitialSearchFilter("people", "GAMES", PRODUCTION_SUPPORTED_FILTERS),
  ).toBe("people");
  expect(
    resolveInitialSearchFilter("users", "SCREEN", PRODUCTION_SUPPORTED_FILTERS),
  ).toBe("users");

  // Browse
  expect(resolveInitialBrowseSearchParams({}, "GAMES").types).toStrictEqual([
    "GAME",
  ]);
  expect(
    resolveInitialBrowseSearchParams({ type: "all" }, "GAMES").types,
  ).toStrictEqual([]);
  expect(
    resolveInitialBrowseSearchParams({ type: "movie" }, "GAMES").types,
  ).toStrictEqual(["MOVIE"]);

  // Directories
  expect(resolveInitialDirectoryFilter(undefined, "SCREEN")).toBe("SCREEN");
  expect(resolveInitialDirectoryFilter("all", "SCREEN")).toBe("ALL");
  expect(resolveInitialDirectoryFilter("games", "SCREEN")).toBe("GAME");
});

test("matches directory content filters accurately for Games, Screen, Movies, and Shows", () => {
  expect(matchesDirectoryContentFilter(["GAME"], "SCREEN")).toBe(false);
  expect(matchesDirectoryContentFilter(["MOVIE"], "SCREEN")).toBe(true);
  expect(matchesDirectoryContentFilter(["SERIES"], "SCREEN")).toBe(true);
  expect(matchesDirectoryContentFilter(["GAME", "MOVIE"], "SCREEN")).toBe(true);
  expect(matchesDirectoryContentFilter(["MOVIE"], "SERIES")).toBe(false);
  expect(matchesDirectoryContentFilter(["GAME"], "ALL")).toBe(true);
});

test("preserves explicit All selection in directory URLs when user has non-All default focus", () => {
  expect(buildDirectoryHref("/browse/genres", "GAME", "GAME")).toBe(
    "/browse/genres",
  );
  expect(buildDirectoryHref("/browse/genres", "ALL", "GAME")).toBe(
    "/browse/genres?type=all",
  );
  expect(buildDirectoryBrowseHref({ genres: ["action"] }, "ALL", "GAMES")).toBe(
    "/browse?type=all&genre=action",
  );
  expect(
    buildDirectoryBrowseHref({ genres: ["action"] }, "GAME", "GAMES"),
  ).toBe("/browse?genre=action");
  expect(getBrowseTypesForDirectoryFilter("SCREEN")).toStrictEqual([
    "MOVIE",
    "SERIES",
  ]);
});
