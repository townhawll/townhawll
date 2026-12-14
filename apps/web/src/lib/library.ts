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
  getQueryArgsForLibraryView,
  inferIsTitleReleased,
  sortUpcomingEntries,
  toReleaseDateSortKey,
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
    createdAt: entry.createdAt,
    id: entry.title.id,
    isReleased: inferIsTitleReleased(entry.title.releaseDate),
    item: toCatalogueTitleItem(entry.title),
    owned: entry.owned,
    rating: entry.rating,
    releaseDateSortKey: toReleaseDateSortKey(entry.title.releaseDate),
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
  const queryArgs = getQueryArgsForLibraryView(filters.view);
  const isUpcoming = filters.view === "upcoming";

  const [gamesCountRes, moviesCountRes, showsCountRes, currentRes] =
    await Promise.all([
      readLibrary(db, session, { kind: "GAME", page: 1, pageSize: 1 }),
      readLibrary(db, session, { kind: "MOVIE", page: 1, pageSize: 1 }),
      readLibrary(db, session, { kind: "SERIES", page: 1, pageSize: 1 }),
      readLibrary(db, session, {
        ...queryArgs,
        ...(trimmedQuery ? { query: trimmedQuery } : {}),
        sort: isUpcoming ? "release" : filters.sort,
        page: isUpcoming ? 1 : filters.page,
        pageSize: isUpcoming ? 100 : pageSize,
      }),
    ]);

  const counts: LibraryCounts = {
    all: currentRes.counts.total,
    byStatus: currentRes.counts.byStatus,
    games: gamesCountRes.total,
    movies: moviesCountRes.total,
    ownedGames: currentRes.counts.owned,
    shows: showsCountRes.total,
  };

  const mappedItems = currentRes.items.map(mapCardToLibraryEntry);

  if (isUpcoming) {
    const upcomingOnly = mappedItems.filter((item) => !item.isReleased);
    const ordered =
      filters.sort === "updated"
        ? sortUpcomingEntries(upcomingOnly)
        : upcomingOnly;
    const total = ordered.length;
    const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
    const safePage =
      totalPages === 0 ? 1 : Math.min(Math.max(1, filters.page), totalPages);
    const start = (safePage - 1) * pageSize;
    counts.upcoming = total;

    return {
      counts,
      items: ordered.slice(start, start + pageSize),
      page: safePage,
      pageSize,
      total,
    };
  }

  return {
    counts,
    items: mappedItems,
    page: currentRes.page,
    pageSize: currentRes.pageSize,
    total: currentRes.total,
  };
}
