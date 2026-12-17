import { expect, test } from "vitest";

import {
  buildLibraryHref,
  computeLibraryCounts,
  filterLibraryEntries,
  getAvailableStatusesForTitle,
  inferIsTitleReleased,
  parseLibraryViewParam,
  sanitizeLibraryFilterState,
  toReleaseDateSortKey,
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
    releaseDateSortKey: "2022-02-25",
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
    releaseDateSortKey: "2023-08-03",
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
    releaseDateSortKey: "2024-03-01",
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
    releaseDateSortKey: "2027-06-01",
    status: "INTERESTED_IN",
    updatedAt: "2026-12-06T10:00:00.000Z",
  },
  {
    id: "lib-5",
    isReleased: false,
    item: {
      id: "t-5",
      kind: "MOVIE",
      releaseYear: 2026,
      slug: "dune-part-three",
      title: "Dune: Part Three",
    },
    owned: false,
    rating: null,
    releaseDateSortKey: "2026-12-18",
    status: "INTERESTED_IN",
    updatedAt: "2026-12-05T10:00:00.000Z",
  },
];

test("enforces title kind and release-state eligibility for tracking statuses", () => {
  expect(getAvailableStatusesForTitle("GAME", true)).toStrictEqual([
    "PLAYING",
    "WANT_TO_PLAY",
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
  expect(toReleaseDateSortKey({ date: "2026-12-18", precision: "DAY" })).toBe(
    "2026-12-18",
  );
});

test("counts owned-only games, views, and sorts upcoming by nearest release", () => {
  const counts = computeLibraryCounts(SAMPLE_ENTRIES);
  expect(counts.all).toBe(5);
  expect(counts.games).toBe(2);
  expect(counts.ownedGames).toBe(2);
  expect(counts.movies).toBe(2);
  expect(counts.shows).toBe(1);
  expect(counts.upcoming).toBe(2);
  expect(counts.byStatus.COMPLETED).toBe(1);

  const ownedSearch = filterLibraryEntries(SAMPLE_ENTRIES, {
    page: 1,
    query: "baldur",
    sort: "updated",
    view: "owned",
  });
  expect(ownedSearch.items.map((e) => e.id)).toStrictEqual(["lib-2"]);

  const byTitle = filterLibraryEntries(SAMPLE_ENTRIES, {
    page: 1,
    query: "",
    sort: "title",
    view: "all",
  });
  expect(byTitle.items.map((e) => e.item.title)).toStrictEqual([
    "Baldur's Gate 3",
    "Dune: Part Three",
    "Dune: Part Two",
    "Dune: Prophecy",
    "Elden Ring",
  ]);

  const upcoming = filterLibraryEntries(SAMPLE_ENTRIES, {
    page: 1,
    query: "",
    sort: "updated",
    view: "upcoming",
  });
  expect(upcoming.items.map((e) => e.id)).toStrictEqual(["lib-5", "lib-4"]);
});

test("parses view params, legacy URLs, and builds clean library URLs", () => {
  expect(parseLibraryViewParam(undefined)).toBe("all");
  expect(parseLibraryViewParam("upcoming")).toBe("upcoming");
  expect(parseLibraryViewParam(undefined, "games")).toBe("games");
  expect(parseLibraryViewParam(undefined, "games", "playing")).toBe("playing");
  expect(parseLibraryViewParam(undefined, "games", null, "1")).toBe("owned");
  expect(
    sanitizeLibraryFilterState({
      page: 0,
      query: "",
      sort: "title",
      view: "playing",
    }),
  ).toStrictEqual({
    page: 1,
    query: "",
    sort: "title",
    view: "playing",
  });
  expect(
    buildLibraryHref({ view: "owned", sort: "title", query: "elden" }),
  ).toBe("/library?view=owned&sort=title&q=elden");
  expect(buildLibraryHref({ view: "all" })).toBe("/library");
});
