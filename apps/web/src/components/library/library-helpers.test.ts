import { expect, test } from "vitest";

import {
  buildLibraryHref,
  computeLibraryCounts,
  filterLibraryEntries,
  getAvailableStatusesForTitle,
  getContextualStatusFilters,
  inferIsTitleReleased,
  resolveInitialLibraryTab,
  sanitizeLibraryFilterState,
} from "./library-helpers";
import type { LibraryEntryItem } from "./library-types";

const SAMPLE_ENTRIES: LibraryEntryItem[] = [
  {
    id: "lib-1",
    isReleased: true,
    item: {
      id: "t-1",
      kind: "GAME",
      releaseYear: 2022,
      slug: "elden-ring",
      title: "Elden Ring",
    },
    owned: true,
    rating: null,
    status: "COMPLETED",
    updatedAt: "2026-12-09T10:00:00.000Z",
  },
  {
    id: "lib-2",
    isReleased: true,
    item: {
      id: "t-2",
      kind: "GAME",
      releaseYear: 2023,
      slug: "baldurs-gate-3",
      title: "Baldur's Gate 3",
    },
    owned: true,
    rating: null,
    status: null,
    updatedAt: "2026-12-08T10:00:00.000Z",
  },
  {
    id: "lib-3",
    isReleased: true,
    item: {
      id: "t-3",
      kind: "MOVIE",
      releaseYear: 2024,
      slug: "dune-part-two",
      title: "Dune: Part Two",
    },
    owned: false,
    rating: null,
    status: "WATCHED",
    updatedAt: "2026-12-07T10:00:00.000Z",
  },
  {
    id: "lib-4",
    isReleased: false,
    item: {
      id: "t-4",
      kind: "SERIES",
      releaseYear: 2027,
      slug: "dune-prophecy-s2",
      title: "Dune: Prophecy",
    },
    owned: false,
    rating: null,
    status: "INTERESTED_IN",
    updatedAt: "2026-12-06T10:00:00.000Z",
  },
];

test("enforces title kind and release-state eligibility for tracking statuses", () => {
  expect(getAvailableStatusesForTitle("GAME", true)).toStrictEqual([
    "WANT_TO_PLAY",
    "PLAYING",
    "COMPLETED",
    "ABANDONED",
  ]);
  expect(getAvailableStatusesForTitle("MOVIE", false)).toStrictEqual([
    "INTERESTED_IN",
  ]);
  expect(getAvailableStatusesForTitle("MOVIE", true)).toStrictEqual([
    "WATCHED",
  ]);
  expect(getAvailableStatusesForTitle("SERIES", false)).toStrictEqual([
    "INTERESTED_IN",
  ]);
  expect(getAvailableStatusesForTitle("SERIES", true)).toStrictEqual([
    "WATCHED",
  ]);
});

test("infers release status from DAY, MONTH, YEAR, and null dates", () => {
  const now = new Date("2026-12-09T00:00:00.000Z");
  expect(
    inferIsTitleReleased({ date: "2026-12-01", precision: "DAY" }, now),
  ).toBe(true);
  expect(
    inferIsTitleReleased({ date: "2026-12-25", precision: "DAY" }, now),
  ).toBe(false);
  expect(
    inferIsTitleReleased({ month: 12, precision: "MONTH", year: 2026 }, now),
  ).toBe(true);
  expect(inferIsTitleReleased({ precision: "YEAR", year: 2027 }, now)).toBe(
    false,
  );
  expect(inferIsTitleReleased(null, now)).toBe(false);
});

test("counts owned-only games without status and filters contextually", () => {
  const counts = computeLibraryCounts(SAMPLE_ENTRIES);
  expect(counts.all).toBe(4);
  expect(counts.games).toBe(2);
  expect(counts.ownedGames).toBe(2);
  expect(counts.movies).toBe(1);
  expect(counts.shows).toBe(1);
  expect(counts.byStatus.COMPLETED).toBe(1);

  const ownedNoStatus = filterLibraryEntries(SAMPLE_ENTRIES, {
    ownedOnly: true,
    page: 1,
    query: "baldur",
    status: null,
    tab: "games",
  });
  expect(ownedNoStatus.items.map((e) => e.id)).toStrictEqual(["lib-2"]);

  expect(getContextualStatusFilters("games")).not.toContain("WATCHED");
  expect(getContextualStatusFilters("movies")).toStrictEqual([
    "INTERESTED_IN",
    "WATCHED",
  ]);

  const sanitized = sanitizeLibraryFilterState({
    ownedOnly: true,
    page: 1,
    query: "",
    status: "PLAYING",
    tab: "movies",
  });
  expect(sanitized.ownedOnly).toBe(false);
  expect(sanitized.status).toBeNull();
});

test("respects saved ContentFocus defaults and explicit URL tab overrides", () => {
  expect(resolveInitialLibraryTab(undefined, null)).toBe("all");
  expect(resolveInitialLibraryTab(undefined, "GAMES")).toBe("games");
  expect(resolveInitialLibraryTab(undefined, "SCREEN")).toBe("screen");
  expect(resolveInitialLibraryTab("shows", "GAMES")).toBe("shows");
  expect(resolveInitialLibraryTab("movies", "SCREEN")).toBe("movies");
  expect(buildLibraryHref({ ownedOnly: true, tab: "games" }, "games")).toBe(
    "/library?owned=1",
  );
});
