import { expect, test } from "vitest";

import type { CatalogueTitleItem } from "../catalogue/catalogue-types";
import {
  filterCatalogueByFocus,
  hasAnyHomepageData,
  resolveInitialContentFocus,
} from "./home-helpers";
import { formatCompactInterestCount } from "./upcoming-titles-list";

const SAMPLE_ITEMS: readonly CatalogueTitleItem[] = [
  {
    id: "1",
    kind: "GAME",
    releaseYear: 2022,
    slug: "elden-ring",
    title: "Elden Ring",
  },
  {
    id: "2",
    kind: "MOVIE",
    releaseYear: 2024,
    slug: "dune-part-two",
    title: "Dune: Part Two",
  },
  {
    id: "3",
    kind: "SERIES",
    releaseYear: 2022,
    slug: "severance",
    title: "Severance",
  },
];

test("resolves initial content focus from query param or onboarding preference", () => {
  expect(resolveInitialContentFocus("games", "SCREEN")).toBe("games");
  expect(resolveInitialContentFocus("SCREEN", "GAMES")).toBe("screen");
  expect(resolveInitialContentFocus("all", "GAMES")).toBe("all");
  expect(resolveInitialContentFocus("invalid", "GAMES")).toBe("games");
  expect(resolveInitialContentFocus(null, "SCREEN")).toBe("screen");
  expect(resolveInitialContentFocus(null, "BOTH")).toBe("all");
  expect(resolveInitialContentFocus(null, null)).toBe("all");
});

test("filters catalogue items by content focus cleanly", () => {
  expect(
    filterCatalogueByFocus(SAMPLE_ITEMS, "all").map((i) => i.id),
  ).toStrictEqual(["1", "2", "3"]);
  expect(
    filterCatalogueByFocus(SAMPLE_ITEMS, "games").map((i) => i.id),
  ).toStrictEqual(["1"]);
  expect(
    filterCatalogueByFocus(SAMPLE_ITEMS, "screen").map((i) => i.id),
  ).toStrictEqual(["2", "3"]);
});

test("detects whether homepage catalogue data has any populated sections", () => {
  expect(
    hasAnyHomepageData({
      comingSoon: [],
      discoverMore: [],
      hyped: [],
      recentlyReleased: [],
    }),
  ).toBe(false);

  expect(
    hasAnyHomepageData({
      comingSoon: [],
      discoverMore: [],
      hyped: SAMPLE_ITEMS.slice(0, 1),
      recentlyReleased: [],
    }),
  ).toBe(true);
});

test("formats compact interest counts cleanly", () => {
  expect(formatCompactInterestCount(0)).toBe("0");
  expect(formatCompactInterestCount(42)).toBe("42");
  expect(formatCompactInterestCount(13_000)).toBe("13K");
  expect(formatCompactInterestCount(78_100)).toBe("78.1K");
  expect(formatCompactInterestCount(1_250_000)).toBe("1.3M");
});
