import type { LibraryEntryItem } from "./library-types";

const DEV_LIBRARY_ENTRIES: readonly LibraryEntryItem[] = [
  {
    id: "dev-lib-1",
    isReleased: true,
    item: {
      id: "dev-game-1",
      kind: "GAME",
      releaseYear: 2022,
      slug: "elden-ring",
      title: "Elden Ring",
    },
    owned: true,
    status: "COMPLETED",
    updatedAt: "2026-12-09T10:00:00.000Z",
  },
  {
    id: "dev-lib-2",
    isReleased: true,
    item: {
      id: "dev-game-2",
      kind: "GAME",
      releaseYear: 2023,
      slug: "alan-wake-2",
      title: "Alan Wake 2",
    },
    owned: true,
    status: "PLAYING",
    updatedAt: "2026-12-08T15:00:00.000Z",
  },
  {
    id: "dev-lib-3",
    isReleased: true,
    item: {
      id: "dev-game-3",
      kind: "GAME",
      releaseYear: 2023,
      slug: "baldurs-gate-3",
      title: "Baldur's Gate 3",
    },
    owned: true,
    status: null,
    updatedAt: "2026-12-08T09:00:00.000Z",
  },
  {
    id: "dev-lib-4",
    isReleased: false,
    item: {
      id: "dev-game-4",
      kind: "GAME",
      releaseYear: 2025,
      slug: "hades-ii",
      title: "Hades II",
    },
    owned: false,
    status: "WANT_TO_PLAY",
    updatedAt: "2026-12-07T18:00:00.000Z",
  },
  {
    id: "dev-lib-5",
    isReleased: true,
    item: {
      id: "dev-movie-1",
      kind: "MOVIE",
      releaseYear: 2024,
      slug: "dune-part-two",
      title: "Dune: Part Two",
    },
    owned: false,
    status: "WATCHED",
    updatedAt: "2026-12-06T20:00:00.000Z",
  },
  {
    id: "dev-lib-6",
    isReleased: false,
    item: {
      id: "dev-movie-2",
      kind: "MOVIE",
      releaseYear: 2026,
      slug: "dune-messiah",
      title: "Dune: Messiah",
    },
    owned: false,
    status: "INTERESTED_IN",
    updatedAt: "2026-12-05T12:00:00.000Z",
  },
  {
    id: "dev-lib-7",
    isReleased: true,
    item: {
      id: "dev-show-1",
      kind: "SERIES",
      releaseYear: 2023,
      slug: "frieren-beyond-journeys-end",
      title: "Frieren: Beyond Journey's End",
    },
    owned: false,
    status: "WATCHED",
    updatedAt: "2026-12-04T19:00:00.000Z",
  },
];

export function getDevLibraryEntries(): LibraryEntryItem[] {
  if (process.env.NODE_ENV === "production") return [];
  return [...DEV_LIBRARY_ENTRIES];
}
