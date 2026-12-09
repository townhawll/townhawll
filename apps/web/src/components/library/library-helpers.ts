import type { ContentFocus } from "@townhawll/profile";

import type { CatalogueMediaKind } from "@/components/catalogue";
import type {
  GameLibraryStatus,
  LibraryContentTab,
  LibraryCounts,
  LibraryEntryItem,
  LibraryEntryState,
  LibraryFilterState,
  LibraryTrackingStatus,
  ScreenLibraryStatus,
} from "./library-types";

export const DEFAULT_LIBRARY_PAGE_SIZE = 24;

export const GAME_LIBRARY_STATUSES: readonly GameLibraryStatus[] = [
  "WANT_TO_PLAY",
  "PLAYING",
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

export const LIBRARY_TABS: ReadonlyArray<{
  label: string;
  value: LibraryContentTab;
}> = [
  { label: "All", value: "all" },
  { label: "Games", value: "games" },
  { label: "Screen", value: "screen" },
  { label: "Movies", value: "movies" },
  { label: "Shows", value: "shows" },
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

export function getAvailableStatusesForTitle(
  kind: CatalogueMediaKind,
  isReleased: boolean,
): readonly LibraryTrackingStatus[] {
  if (kind === "GAME") {
    return GAME_LIBRARY_STATUSES;
  }
  return isReleased ? ["WATCHED"] : ["INTERESTED_IN"];
}

export function getContextualStatusFilters(
  tab: LibraryContentTab,
): readonly LibraryTrackingStatus[] {
  if (tab === "games") return GAME_LIBRARY_STATUSES;
  if (tab === "screen" || tab === "movies" || tab === "shows") {
    return SCREEN_LIBRARY_STATUSES;
  }
  return ALL_LIBRARY_STATUSES;
}

export function getDefaultLibraryTab(
  savedFocus?: ContentFocus | null,
): LibraryContentTab {
  if (savedFocus === "GAMES") return "games";
  if (savedFocus === "SCREEN") return "screen";
  return "all";
}

export function parseLibraryTabParam(
  raw?: string | null,
): LibraryContentTab | null {
  const normalized = raw?.trim().toLowerCase();
  if (
    normalized === "all" ||
    normalized === "games" ||
    normalized === "screen" ||
    normalized === "movies" ||
    normalized === "shows"
  ) {
    return normalized;
  }
  return null;
}

export function resolveInitialLibraryTab(
  requestedTab?: string | null,
  savedFocus?: ContentFocus | null,
): LibraryContentTab {
  return parseLibraryTabParam(requestedTab) ?? getDefaultLibraryTab(savedFocus);
}

export function parseLibraryStatusParam(
  raw?: string | null,
): LibraryTrackingStatus | null {
  const normalized = raw?.trim().toUpperCase();
  if (!normalized) return null;
  return (ALL_LIBRARY_STATUSES as readonly string[]).includes(normalized)
    ? (normalized as LibraryTrackingStatus)
    : null;
}

export function isEntryActiveInLibrary(state: LibraryEntryState): boolean {
  return state.status !== null || state.owned;
}

export function sanitizeLibraryFilterState(
  filters: LibraryFilterState,
): LibraryFilterState {
  const allowedStatuses = getContextualStatusFilters(filters.tab);
  const validStatus =
    filters.status && allowedStatuses.includes(filters.status)
      ? filters.status
      : null;
  const allowOwned = filters.tab === "all" || filters.tab === "games";

  return {
    ownedOnly: allowOwned ? filters.ownedOnly : false,
    page: Math.max(1, filters.page),
    query: filters.query,
    status: validStatus,
    tab: filters.tab,
  };
}

export function matchesLibraryTab(
  kind: CatalogueMediaKind,
  tab: LibraryContentTab,
): boolean {
  if (tab === "all") return true;
  if (tab === "games") return kind === "GAME";
  if (tab === "screen") return kind === "MOVIE" || kind === "SERIES";
  if (tab === "movies") return kind === "MOVIE";
  return kind === "SERIES";
}

export function computeLibraryCounts(
  entries: readonly LibraryEntryItem[],
): LibraryCounts {
  const byStatus: Partial<Record<LibraryTrackingStatus, number>> = {};
  let games = 0;
  let movies = 0;
  let shows = 0;
  let ownedGames = 0;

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
  }

  return {
    all: games + movies + shows,
    byStatus,
    games,
    movies,
    ownedGames,
    screen: movies + shows,
    shows,
  };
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
    if (!matchesLibraryTab(entry.item.kind, filters.tab)) return false;
    if (filters.status && entry.status !== filters.status) return false;
    if (filters.ownedOnly && !(entry.item.kind === "GAME" && entry.owned)) {
      return false;
    }
    if (
      trimmedQuery &&
      !entry.item.title.toLowerCase().includes(trimmedQuery)
    ) {
      return false;
    }
    return true;
  });

  const sorted = [...filtered].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );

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

export function buildLibraryHref(
  filters: Partial<LibraryFilterState>,
  defaultTab: LibraryContentTab = "all",
): string {
  const state = sanitizeLibraryFilterState({
    ownedOnly: filters.ownedOnly ?? false,
    page: filters.page ?? 1,
    query: filters.query ?? "",
    status: filters.status ?? null,
    tab: filters.tab ?? defaultTab,
  });

  const params = new URLSearchParams();
  if (state.tab !== defaultTab) params.set("tab", state.tab);
  if (state.status) params.set("status", state.status.toLowerCase());
  if (state.ownedOnly) params.set("owned", "1");
  if (state.query.trim()) params.set("q", state.query.trim());
  if (state.page > 1) params.set("page", String(state.page));

  const qs = params.toString();
  return qs ? `/library?${qs}` : "/library";
}
