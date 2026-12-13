import {
  getPublicTitleInterestCount,
  getTitleLibraryState as readTitleState,
  listUserLibrary as readLibrary,
  setGameOwnership as writeGameOwnership,
  setLibraryStatus as writeStatus,
  type ListUserLibraryInput,
  type SetGameOwnershipInput,
  type SetLibraryStatusInput,
} from "@townhawll/content/user-library";
import { db } from "@townhawll/db";

import { auth } from "@/auth";
import {
  DEFAULT_LIBRARY_PAGE_SIZE,
  inferIsTitleReleased,
  type LibraryCounts,
  type LibraryEntryItem,
  type LibraryFilterState,
} from "@/components/library";
import { toCatalogueTitleItem } from "@/lib/public-catalogue-adapters";

export async function getTitleLibraryState(titleId: string) {
  return readTitleState(db, await auth(), titleId);
}

export function getTitleInterestCount(titleId: string) {
  return getPublicTitleInterestCount(db, titleId);
}

export async function listUserLibrary(input?: ListUserLibraryInput) {
  return readLibrary(db, await auth(), input);
}

export async function setLibraryStatus(input: SetLibraryStatusInput) {
  return writeStatus(db, await auth(), input);
}

export async function setGameOwnership(input: SetGameOwnershipInput) {
  return writeGameOwnership(db, await auth(), input);
}

function mapCardToLibraryEntry(
  entry: Awaited<ReturnType<typeof readLibrary>>["items"][number],
): LibraryEntryItem {
  return {
    id: entry.title.id,
    isReleased: inferIsTitleReleased(entry.title.releaseDate),
    item: toCatalogueTitleItem(entry.title),
    owned: entry.owned,
    rating: entry.rating,
    status: entry.status,
    updatedAt: entry.updatedAt,
  };
}

export async function loadUserLibraryPage(
  filters: LibraryFilterState,
): Promise<{
  counts: LibraryCounts;
  items: LibraryEntryItem[];
  page: number;
  pageSize: number;
  total: number;
}> {
  const session = await auth();
  const trimmedQuery = filters.query.trim() || undefined;
  const pageSize = DEFAULT_LIBRARY_PAGE_SIZE;

  const [gamesCountRes, moviesCountRes, showsCountRes, currentRes] =
    await Promise.all([
      readLibrary(db, session, { kind: "GAME", page: 1, pageSize: 1 }),
      readLibrary(db, session, { kind: "MOVIE", page: 1, pageSize: 1 }),
      readLibrary(db, session, { kind: "SERIES", page: 1, pageSize: 1 }),
      filters.tab === "screen"
        ? readLibrary(db, session, {
            page: 1,
            pageSize: 100,
            ...(trimmedQuery ? { query: trimmedQuery } : {}),
            ...(filters.status ? { status: filters.status } : {}),
          })
        : readLibrary(db, session, {
            ...(filters.tab === "games"
              ? { kind: "GAME" as const }
              : filters.tab === "movies"
                ? { kind: "MOVIE" as const }
                : filters.tab === "shows"
                  ? { kind: "SERIES" as const }
                  : {}),
            ...(filters.status ? { status: filters.status } : {}),
            ...(filters.ownedOnly ? { owned: true } : {}),
            ...(trimmedQuery ? { query: trimmedQuery } : {}),
            page: filters.page,
            pageSize,
          }),
    ]);

  const counts: LibraryCounts = {
    all: currentRes.counts.total,
    byStatus: currentRes.counts.byStatus,
    games: gamesCountRes.total,
    movies: moviesCountRes.total,
    ownedGames: currentRes.counts.owned,
    screen: moviesCountRes.total + showsCountRes.total,
    shows: showsCountRes.total,
  };

  if (filters.tab === "screen") {
    const screenItems = currentRes.items
      .filter((item) => item.title.kind !== "GAME")
      .map(mapCardToLibraryEntry);
    const total = screenItems.length;
    const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
    const safePage =
      totalPages === 0 ? 1 : Math.min(Math.max(1, filters.page), totalPages);
    const start = (safePage - 1) * pageSize;
    return {
      counts,
      items: screenItems.slice(start, start + pageSize),
      page: safePage,
      pageSize,
      total,
    };
  }

  return {
    counts,
    items: currentRes.items.map(mapCardToLibraryEntry),
    page: currentRes.page,
    pageSize: currentRes.pageSize,
    total: currentRes.total,
  };
}
