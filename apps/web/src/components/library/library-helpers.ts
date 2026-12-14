import type { CatalogueMediaKind } from "@/components/catalogue";
import type {
  GameLibraryStatus,
  LibraryCounts,
  LibraryEntryItem,
  LibraryEntryState,
  LibraryFilterState,
  LibrarySortOption,
  LibraryTrackingStatus,
  LibraryViewId,
  ScreenLibraryStatus,
} from "./library-types";

export const DEFAULT_LIBRARY_PAGE_SIZE = 24;

export const GAME_LIBRARY_STATUSES: readonly GameLibraryStatus[] = [
  "PLAYING",
  "WANT_TO_PLAY",
  "COMPLETED",
  "ABANDONED",
];

export const SCREEN_LIBRARY_STATUSES: readonly ScreenLibraryStatus[] = [
  "INTERESTED_IN",
  "WATCHED",
];

export const ALL_LIBRARY_STATUSES: readonly LibraryTrackingStatus[] = [
  ...GAME_LIBRARY_STATUSES,
  ...SCREEN_LIBRARY_STATUSES,
];

export const LIBRARY_STATUS_LABELS: Readonly<
  Record<LibraryTrackingStatus, string>
> = {
  ABANDONED: "Abandoned",
  COMPLETED: "Completed",
  INTERESTED_IN: "Interested In",
  PLAYING: "Playing",
  WANT_TO_PLAY: "Want to Play",
  WATCHED: "Watched",
};

export const LIBRARY_VIEW_LABELS: Readonly<Record<LibraryViewId, string>> = {
  all: "All Titles",
  games: "Games",
  movies: "Movies",
  shows: "Shows",
  playing: "Playing",
  want_to_play: "Want to Play",
  completed: "Completed",
  abandoned: "Abandoned",
  owned: "Owned",
  interested_in: "Interested In",
  watched: "Watched",
  upcoming: "Upcoming",
};

export const LIBRARY_NAV_GROUPS: ReadonlyArray<{
  items: readonly { label: string; view: LibraryViewId }[];
  label: string;
}> = [
  {
    label: "Library",
    items: [
      { view: "all", label: "All Titles" },
      { view: "games", label: "Games" },
      { view: "movies", label: "Movies" },
      { view: "shows", label: "Shows" },
    ],
  },
  {
    label: "Games",
    items: [
      { view: "playing", label: "Playing" },
      { view: "want_to_play", label: "Want to Play" },
      { view: "completed", label: "Completed" },
      { view: "abandoned", label: "Abandoned" },
      { view: "owned", label: "Owned" },
    ],
  },
  {
    label: "Screen",
    items: [
      { view: "interested_in", label: "Interested In" },
      { view: "watched", label: "Watched" },
    ],
  },
  {
    label: "Upcoming",
    items: [{ view: "upcoming", label: "Upcoming" }],
  },
];

export const LIBRARY_SORT_OPTIONS: ReadonlyArray<{
  label: string;
  value: LibrarySortOption;
}> = [
  { label: "Recently updated", value: "updated" },
  { label: "Recently added", value: "added" },
  { label: "Title name", value: "title" },
  { label: "Release date", value: "release" },
];

export function isGameLibraryStatus(
  status: LibraryTrackingStatus,
): status is GameLibraryStatus {
  return (GAME_LIBRARY_STATUSES as readonly string[]).includes(status);
}

export function isScreenLibraryStatus(
  status: LibraryTrackingStatus,
): status is ScreenLibraryStatus {
  return (SCREEN_LIBRARY_STATUSES as readonly string[]).includes(status);
}

export function inferIsTitleReleased(
  releaseDate?: {
    precision: "DAY" | "MONTH" | "QUARTER" | "YEAR";
    date?: string;
    year?: number;
    month?: number;
    quarter?: number;
  } | null,
  now = new Date(),
): boolean {
  if (!releaseDate) return false;
  const todayIso = now.toISOString().slice(0, 10);

  if (releaseDate.precision === "DAY" && releaseDate.date) {
    return releaseDate.date <= todayIso;
  }

  if (
    releaseDate.precision === "MONTH" &&
    typeof releaseDate.year === "number" &&
    typeof releaseDate.month === "number"
  ) {
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth() + 1;
    return (
      releaseDate.year < currentYear ||
      (releaseDate.year === currentYear && releaseDate.month <= currentMonth)
    );
  }

  if (
    releaseDate.precision === "QUARTER" &&
    typeof releaseDate.year === "number" &&
    typeof releaseDate.quarter === "number"
  ) {
    const currentYear = now.getUTCFullYear();
    const currentQuarter = Math.floor(now.getUTCMonth() / 3) + 1;
    return (
      releaseDate.year < currentYear ||
      (releaseDate.year === currentYear &&
        releaseDate.quarter <= currentQuarter)
    );
  }

  if (typeof releaseDate.year === "number") {
    return releaseDate.year <= now.getUTCFullYear();
  }

  return false;
}

export function toReleaseDateSortKey(
  releaseDate?: {
    precision: "DAY" | "MONTH" | "QUARTER" | "YEAR";
    date?: string;
    year?: number;
    month?: number;
    quarter?: number;
  } | null,
): string | null {
  if (!releaseDate) return null;
  if (releaseDate.precision === "DAY" && releaseDate.date) {
    return releaseDate.date;
  }
  if (
    releaseDate.precision === "MONTH" &&
    typeof releaseDate.year === "number" &&
    typeof releaseDate.month === "number"
  ) {
    return `${String(releaseDate.year).padStart(4, "0")}-${String(releaseDate.month).padStart(2, "0")}-28`;
  }
  if (
    releaseDate.precision === "QUARTER" &&
    typeof releaseDate.year === "number" &&
    typeof releaseDate.quarter === "number"
  ) {
    return `${String(releaseDate.year).padStart(4, "0")}-${String(releaseDate.quarter * 3).padStart(2, "0")}-28`;
  }
  if (typeof releaseDate.year === "number") {
    return `${String(releaseDate.year).padStart(4, "0")}-12-31`;
  }
  return null;
}

export function getAvailableStatusesForTitle(
  kind: CatalogueMediaKind,
  isReleased: boolean,
): readonly LibraryTrackingStatus[] {
  if (kind === "GAME") {
    return GAME_LIBRARY_STATUSES;
  }
  return isReleased ? ["WATCHED"] : ["INTERESTED_IN"];
}

export function parseLibraryViewParam(
  raw?: string | null,
  legacyTab?: string | null,
  legacyStatus?: string | null,
  legacyOwned?: string | null,
): LibraryViewId {
  const view = raw?.trim().toLowerCase();
  if (view && view in LIBRARY_VIEW_LABELS) {
    return view as LibraryViewId;
  }

  const status = legacyStatus?.trim().toLowerCase();
  if (status && status in LIBRARY_VIEW_LABELS) {
    return status as LibraryViewId;
  }

  if (legacyOwned === "1" || legacyOwned === "true") {
    return "owned";
  }

  const tab = legacyTab?.trim().toLowerCase();
  if (tab === "games" || tab === "movies" || tab === "shows") {
    return tab;
  }
  if (tab === "screen") return "movies";

  return "all";
}

export function parseLibrarySortParam(raw?: string | null): LibrarySortOption {
  const normalized = raw?.trim().toLowerCase();
  if (
    normalized === "updated" ||
    normalized === "added" ||
    normalized === "title" ||
    normalized === "release"
  ) {
    return normalized;
  }
  return "updated";
}

export function isEntryActiveInLibrary(state: LibraryEntryState): boolean {
  return state.status !== null || state.owned;
}

export function sanitizeLibraryFilterState(
  filters: LibraryFilterState,
): LibraryFilterState {
  return {
    page: Math.max(1, filters.page),
    query: filters.query,
    sort: filters.sort ?? "updated",
    view: filters.view in LIBRARY_VIEW_LABELS ? filters.view : "all",
  };
}

export function matchesLibraryView(
  entry: LibraryEntryItem,
  view: LibraryViewId,
): boolean {
  switch (view) {
    case "all":
      return true;
    case "games":
      return entry.item.kind === "GAME";
    case "movies":
      return entry.item.kind === "MOVIE";
    case "shows":
      return entry.item.kind === "SERIES";
    case "playing":
      return entry.item.kind === "GAME" && entry.status === "PLAYING";
    case "want_to_play":
      return entry.item.kind === "GAME" && entry.status === "WANT_TO_PLAY";
    case "completed":
      return entry.item.kind === "GAME" && entry.status === "COMPLETED";
    case "abandoned":
      return entry.item.kind === "GAME" && entry.status === "ABANDONED";
    case "owned":
      return entry.item.kind === "GAME" && entry.owned;
    case "interested_in":
      return entry.status === "INTERESTED_IN";
    case "watched":
      return entry.status === "WATCHED";
    case "upcoming":
      return !entry.isReleased;
  }
}

export function getQueryArgsForLibraryView(view: LibraryViewId): {
  kind?: CatalogueMediaKind;
  owned?: boolean;
  status?: LibraryTrackingStatus;
} {
  switch (view) {
    case "games":
      return { kind: "GAME" };
    case "movies":
      return { kind: "MOVIE" };
    case "shows":
      return { kind: "SERIES" };
    case "playing":
      return { kind: "GAME", status: "PLAYING" };
    case "want_to_play":
      return { kind: "GAME", status: "WANT_TO_PLAY" };
    case "completed":
      return { kind: "GAME", status: "COMPLETED" };
    case "abandoned":
      return { kind: "GAME", status: "ABANDONED" };
    case "owned":
      return { kind: "GAME", owned: true };
    case "interested_in":
      return { status: "INTERESTED_IN" };
    case "watched":
      return { status: "WATCHED" };
    case "all":
    case "upcoming":
      return {};
  }
}

export function computeLibraryCounts(
  entries: readonly LibraryEntryItem[],
): LibraryCounts {
  const byStatus: Partial<Record<LibraryTrackingStatus, number>> = {};
  let games = 0;
  let movies = 0;
  let shows = 0;
  let ownedGames = 0;
  let upcoming = 0;

  for (const entry of entries) {
    if (!isEntryActiveInLibrary(entry)) continue;

    if (entry.item.kind === "GAME") {
      games += 1;
      if (entry.owned) ownedGames += 1;
    } else if (entry.item.kind === "MOVIE") {
      movies += 1;
    } else {
      shows += 1;
    }

    if (entry.status) {
      byStatus[entry.status] = (byStatus[entry.status] ?? 0) + 1;
    }

    if (!entry.isReleased) {
      upcoming += 1;
    }
  }

  return {
    all: games + movies + shows,
    byStatus,
    games,
    movies,
    ownedGames,
    shows,
    upcoming,
  };
}

export function sortUpcomingEntries(
  entries: readonly LibraryEntryItem[],
): LibraryEntryItem[] {
  return [...entries].sort((a, b) => {
    const aKey = a.releaseDateSortKey;
    const bKey = b.releaseDateSortKey;
    if (aKey && bKey) {
      const cmp = aKey.localeCompare(bKey);
      if (cmp !== 0) return cmp;
    } else if (aKey) {
      return -1;
    } else if (bKey) {
      return 1;
    }
    return a.item.title.localeCompare(b.item.title);
  });
}

function compareEntries(
  a: LibraryEntryItem,
  b: LibraryEntryItem,
  sort: LibrarySortOption,
): number {
  if (sort === "title") {
    return a.item.title.localeCompare(b.item.title);
  }
  if (sort === "added") {
    return (b.createdAt ?? b.updatedAt).localeCompare(
      a.createdAt ?? a.updatedAt,
    );
  }
  if (sort === "release") {
    const aKey = a.releaseDateSortKey ?? "";
    const bKey = b.releaseDateSortKey ?? "";
    if (aKey !== bKey) return bKey.localeCompare(aKey);
    const yearDiff = (b.item.releaseYear ?? 0) - (a.item.releaseYear ?? 0);
    if (yearDiff !== 0) return yearDiff;
  }
  return b.updatedAt.localeCompare(a.updatedAt);
}

export function filterLibraryEntries(
  entries: readonly LibraryEntryItem[],
  rawFilters: LibraryFilterState,
  pageSize = DEFAULT_LIBRARY_PAGE_SIZE,
): {
  items: LibraryEntryItem[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
} {
  const filters = sanitizeLibraryFilterState(rawFilters);
  const trimmedQuery = filters.query.trim().toLowerCase();

  const filtered = entries.filter((entry) => {
    if (!isEntryActiveInLibrary(entry)) return false;
    if (!matchesLibraryView(entry, filters.view)) return false;
    if (
      trimmedQuery &&
      !entry.item.title.toLowerCase().includes(trimmedQuery)
    ) {
      return false;
    }
    return true;
  });

  const sorted =
    filters.view === "upcoming" && filters.sort === "updated"
      ? sortUpcomingEntries(filtered)
      : [...filtered].sort((a, b) => compareEntries(a, b, filters.sort));

  const totalCount = sorted.length;
  const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / pageSize);
  const safePage =
    totalPages === 0 ? 1 : Math.min(Math.max(1, filters.page), totalPages);
  const start = (safePage - 1) * pageSize;

  return {
    items: sorted.slice(start, start + pageSize),
    page: safePage,
    pageSize,
    totalCount,
    totalPages,
  };
}

export function buildLibraryHref(filters: Partial<LibraryFilterState>): string {
  const state = sanitizeLibraryFilterState({
    page: filters.page ?? 1,
    query: filters.query ?? "",
    sort: filters.sort ?? "updated",
    view: filters.view ?? "all",
  });

  const params = new URLSearchParams();
  if (state.view !== "all") params.set("view", state.view);
  if (state.sort !== "updated") params.set("sort", state.sort);
  if (state.query.trim()) params.set("q", state.query.trim());
  if (state.page > 1) params.set("page", String(state.page));

  const qs = params.toString();
  return qs ? `/library?${qs}` : "/library";
}
