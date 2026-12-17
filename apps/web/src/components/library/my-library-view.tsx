"use client";

import { Button, buttonVariants, cn, Select } from "@townhawll/ui";
import {
  Bookmark,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Film,
  Gamepad2,
  LayoutGrid,
  Library,
  List,
  PackageCheck,
  PauseCircle,
  Play,
  Search,
  Tv,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import {
  removeLibraryEntryAction,
  setGameOwnershipAction,
  setLibraryStatusAction,
} from "@/app/(authenticated)/library/actions";
import {
  CatalogueEmptyState,
  CatalogueGridSkeleton,
} from "@/components/catalogue";

import {
  buildLibraryHref,
  computeLibraryCounts,
  DEFAULT_LIBRARY_PAGE_SIZE,
  filterLibraryEntries,
  isEntryActiveInLibrary,
  LIBRARY_NAV_GROUPS,
  LIBRARY_SORT_OPTIONS,
  LIBRARY_VIEW_LABELS,
  sanitizeLibraryFilterState,
} from "./library-helpers";
import { LibraryTitleCard, LibraryTitleRow } from "./library-title-card";
import type {
  LibraryCounts,
  LibraryEntryItem,
  LibraryFilterState,
  LibraryLayoutMode,
  LibrarySortOption,
  LibraryTrackingStatus,
  LibraryViewId,
} from "./library-types";

const LAYOUT_STORAGE_KEY = "townhawll.library.layout";

function subscribeLayout(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener("townhawll-library-layout", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("townhawll-library-layout", callback);
  };
}

function getLayoutSnapshot(): LibraryLayoutMode {
  try {
    const saved = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (saved === "grid" || saved === "list") return saved;
  } catch {
    // Ignore storage errors.
  }
  return "grid";
}

function getServerLayoutSnapshot(): LibraryLayoutMode {
  return "grid";
}

const VIEW_ICONS: Record<
  LibraryViewId,
  React.ComponentType<{ className?: string }>
> = {
  all: Library,
  games: Gamepad2,
  movies: Film,
  shows: Tv,
  playing: Play,
  want_to_play: Clock,
  completed: CheckCircle2,
  abandoned: PauseCircle,
  owned: PackageCheck,
  interested_in: Bookmark,
  watched: Eye,
  upcoming: CalendarClock,
};

export interface MyLibraryViewProps {
  hasError?: boolean | undefined;
  initialCounts?: LibraryCounts | undefined;
  initialEntries: readonly LibraryEntryItem[];
  initialFilters: LibraryFilterState;
  initialTotal?: number | undefined;
  isBackendAvailable: boolean;
  isLoading?: boolean | undefined;
}

export function MyLibraryView({
  hasError = false,
  initialCounts,
  initialEntries,
  initialFilters,
  initialTotal,
  isBackendAvailable,
  isLoading = false,
}: MyLibraryViewProps) {
  const router = useRouter();
  const [entries, setEntries] = useState<LibraryEntryItem[]>(() => [
    ...initialEntries,
  ]);
  const [hasMutatedEntries, setHasMutatedEntries] = useState(false);
  const [filters, setFilters] = useState<LibraryFilterState>(() =>
    sanitizeLibraryFilterState(initialFilters),
  );
  const [queryInput, setQueryInput] = useState(initialFilters.query);
  const layout = useSyncExternalStore(
    subscribeLayout,
    getLayoutSnapshot,
    getServerLayoutSnapshot,
  );
  const [pendingEntryId, setPendingEntryId] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);

  function updateLayout(next: LibraryLayoutMode) {
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, next);
      window.dispatchEvent(new Event("townhawll-library-layout"));
    } catch {
      // Ignore storage errors.
    }
  }

  const serializedIncoming = `${buildLibraryHref(initialFilters)}|${initialEntries.map((e) => `${e.id}:${e.status}:${e.owned}:${e.rating?.category ?? ""}`).join(",")}`;
  const [prevSerialized, setPrevSerialized] = useState(serializedIncoming);
  if (prevSerialized !== serializedIncoming) {
    setPrevSerialized(serializedIncoming);
    setEntries([...initialEntries]);
    setHasMutatedEntries(false);
    const synced = sanitizeLibraryFilterState(initialFilters);
    setFilters(synced);
    setQueryInput(synced.query);
  }

  const isServerPaged =
    initialCounts !== undefined && initialTotal !== undefined;
  const counts =
    !hasMutatedEntries && initialCounts
      ? initialCounts
      : computeLibraryCounts(entries);

  const pageData =
    isServerPaged && !hasMutatedEntries
      ? {
          items: entries,
          page: filters.page,
          pageSize: DEFAULT_LIBRARY_PAGE_SIZE,
          totalCount: initialTotal,
          totalPages:
            initialTotal === 0
              ? 0
              : Math.ceil(initialTotal / DEFAULT_LIBRARY_PAGE_SIZE),
        }
      : filterLibraryEntries(entries, filters, DEFAULT_LIBRARY_PAGE_SIZE);

  function applyFilters(next: LibraryFilterState) {
    const sanitized = sanitizeLibraryFilterState(next);
    setFilters(sanitized);
    router.replace(buildLibraryHref(sanitized), { scroll: false });
  }

  async function handleSetStatus(
    entryId: string,
    nextStatus: LibraryTrackingStatus | null,
  ) {
    const target = entries.find((item) => item.id === entryId);
    if (!target || pendingEntryId === entryId) return;

    const previousEntries = entries;
    setMutationError(null);
    setPendingEntryId(entryId);
    setHasMutatedEntries(true);

    const nextUpdatedAt = new Date().toISOString();
    setEntries((prev) =>
      prev
        .map((item) =>
          item.id === entryId
            ? { ...item, status: nextStatus, updatedAt: nextUpdatedAt }
            : item,
        )
        .filter((item) => isEntryActiveInLibrary(item)),
    );

    if (!isBackendAvailable) {
      setPendingEntryId(null);
      return;
    }

    const result = await setLibraryStatusAction({
      status: nextStatus,
      titleId: target.item.id,
    });

    setPendingEntryId(null);

    if (!result.ok) {
      setEntries(previousEntries);
      setMutationError(result.error);
      return;
    }

    const saved = result.state;
    setEntries((prev) =>
      prev
        .map((item) =>
          item.id === entryId
            ? { ...item, owned: saved.owned, status: saved.status }
            : item,
        )
        .filter((item) => isEntryActiveInLibrary(item)),
    );
    router.refresh();
  }

  async function handleToggleOwned(entryId: string) {
    const target = entries.find((item) => item.id === entryId);
    if (!target || target.item.kind !== "GAME" || pendingEntryId === entryId) {
      return;
    }

    const nextOwned = !target.owned;
    const previousEntries = entries;
    setMutationError(null);
    setPendingEntryId(entryId);
    setHasMutatedEntries(true);

    const nextUpdatedAt = new Date().toISOString();
    setEntries((prev) =>
      prev
        .map((item) =>
          item.id === entryId
            ? { ...item, owned: nextOwned, updatedAt: nextUpdatedAt }
            : item,
        )
        .filter((item) => isEntryActiveInLibrary(item)),
    );

    if (!isBackendAvailable) {
      setPendingEntryId(null);
      return;
    }

    const result = await setGameOwnershipAction({
      owned: nextOwned,
      titleId: target.item.id,
    });

    setPendingEntryId(null);

    if (!result.ok) {
      setEntries(previousEntries);
      setMutationError(result.error);
      return;
    }

    const saved = result.state;
    setEntries((prev) =>
      prev
        .map((item) =>
          item.id === entryId
            ? { ...item, owned: saved.owned, status: saved.status }
            : item,
        )
        .filter((item) => isEntryActiveInLibrary(item)),
    );
    router.refresh();
  }

  async function handleRemoveEntry(entryId: string) {
    const target = entries.find((item) => item.id === entryId);
    if (!target || pendingEntryId === entryId) return;

    const previousEntries = entries;
    setMutationError(null);
    setPendingEntryId(entryId);
    setHasMutatedEntries(true);
    setEntries((prev) => prev.filter((item) => item.id !== entryId));

    if (!isBackendAvailable) {
      setPendingEntryId(null);
      return;
    }

    const result = await removeLibraryEntryAction({
      canOwn: target.item.kind === "GAME",
      titleId: target.item.id,
    });
    setPendingEntryId(null);

    if (!result.ok) {
      setEntries(previousEntries);
      setMutationError(result.error);
      return;
    }
    router.refresh();
  }

  function handleSearchSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    applyFilters({ ...filters, page: 1, query: queryInput });
  }

  const viewCounts: Partial<Record<LibraryViewId, number>> = {
    all: counts.all,
    games: counts.games,
    movies: counts.movies,
    shows: counts.shows,
    playing: counts.byStatus.PLAYING ?? 0,
    want_to_play: counts.byStatus.WANT_TO_PLAY ?? 0,
    completed: counts.byStatus.COMPLETED ?? 0,
    abandoned: counts.byStatus.ABANDONED ?? 0,
    owned: counts.ownedGames,
    interested_in: counts.byStatus.INTERESTED_IN ?? 0,
    watched: counts.byStatus.WATCHED ?? 0,
    ...(counts.upcoming !== undefined ? { upcoming: counts.upcoming } : {}),
  };

  const hasActiveFilters = Boolean(
    filters.view !== "all" || filters.query.trim(),
  );
  const currentViewLabel = LIBRARY_VIEW_LABELS[filters.view];

  return (
    <div className="space-y-6">
      <header className="border-b border-border-subtle pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          My Library
        </h1>
      </header>

      <div className="flex flex-col gap-8 lg:flex-row">
        <aside
          aria-label="Library navigation"
          className="hidden w-52 shrink-0 lg:block"
        >
          <nav className="space-y-5">
            {LIBRARY_NAV_GROUPS.map((group) => (
              <div className="space-y-1" key={group.label}>
                <p className="px-2.5 text-[11px] font-medium uppercase tracking-wider text-foreground-muted">
                  {group.label}
                </p>
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const active = filters.view === item.view;
                    const Icon = VIEW_ICONS[item.view];
                    const itemCount = viewCounts[item.view];

                    return (
                      <li key={item.view}>
                        <button
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors duration-fast",
                            active
                              ? "bg-surface-2 font-medium text-foreground"
                              : "text-foreground-secondary hover:bg-surface-1 hover:text-foreground",
                          )}
                          onClick={() =>
                            applyFilters({
                              ...filters,
                              page: 1,
                              view: item.view,
                            })
                          }
                          type="button"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <Icon
                              aria-hidden="true"
                              className={cn(
                                "size-3.5 shrink-0",
                                active
                                  ? "text-foreground"
                                  : "text-foreground-muted",
                              )}
                            />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {typeof itemCount === "number" && itemCount > 0 ? (
                            <span className="text-xs text-foreground-muted tabular-nums">
                              {itemCount}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        <div className="min-w-0 flex-1 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-lg font-semibold tracking-tight text-foreground">
                {currentViewLabel}
              </h2>
              <span className="text-xs text-foreground-muted tabular-nums">
                {pageData.totalCount.toLocaleString("en")}{" "}
                {pageData.totalCount === 1 ? "title" : "titles"}
              </span>
            </div>

            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <div className="lg:hidden">
                <Select<LibraryViewId>
                  aria-label="Library view"
                  className="h-8 w-auto min-w-[8.5rem] bg-surface-1 text-xs"
                  onValueChange={(nextView) =>
                    applyFilters({
                      ...filters,
                      page: 1,
                      view: nextView,
                    })
                  }
                  options={LIBRARY_NAV_GROUPS.flatMap((group) =>
                    group.items.map((item) => ({
                      label: item.label,
                      value: item.view,
                    })),
                  )}
                  value={filters.view}
                />
              </div>

              <form
                aria-label="Search library"
                className="flex h-8 flex-1 items-center gap-1.5 rounded-md border border-border-default bg-surface-1 px-2.5 transition-colors duration-fast hover:border-border-strong focus-within:border-border-strong focus-within:ring-1 focus-within:ring-foreground/20 sm:w-52 sm:flex-initial"
                onSubmit={handleSearchSubmit}
              >
                <Search
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-foreground-muted"
                />
                <input
                  aria-label="Search library titles"
                  className="search-command-input min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-foreground-muted focus:outline-none"
                  onChange={(event) => {
                    const nextValue = event.target.value;
                    setQueryInput(nextValue);
                    if (!nextValue.trim() && filters.query.trim()) {
                      applyFilters({ ...filters, page: 1, query: "" });
                    }
                  }}
                  placeholder="Search library…"
                  type="text"
                  value={queryInput}
                />
                {queryInput ? (
                  <button
                    aria-label="Clear search"
                    className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted hover:text-foreground"
                    onClick={() => {
                      setQueryInput("");
                      applyFilters({ ...filters, page: 1, query: "" });
                    }}
                    type="button"
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                ) : null}
              </form>

              <Select<LibrarySortOption>
                aria-label="Sort library"
                className="h-8 w-auto min-w-[9.5rem] bg-surface-1 text-xs"
                onValueChange={(nextSort) =>
                  applyFilters({
                    ...filters,
                    page: 1,
                    sort: nextSort,
                  })
                }
                options={LIBRARY_SORT_OPTIONS.map((option) => ({
                  label: option.label,
                  value: option.value,
                }))}
                value={filters.sort}
              />

              <div
                aria-label="Layout view"
                className="inline-flex items-center rounded-md border border-border-default bg-surface-1 p-0.5"
                role="group"
              >
                <button
                  aria-label="Grid view"
                  aria-pressed={layout === "grid"}
                  className={cn(
                    "grid size-7 cursor-pointer place-items-center rounded-sm transition-colors",
                    layout === "grid"
                      ? "bg-surface-3 text-foreground"
                      : "text-foreground-muted hover:text-foreground",
                  )}
                  onClick={() => updateLayout("grid")}
                  title="Grid view"
                  type="button"
                >
                  <LayoutGrid aria-hidden="true" className="size-3.5" />
                </button>
                <button
                  aria-label="List view"
                  aria-pressed={layout === "list"}
                  className={cn(
                    "grid size-7 cursor-pointer place-items-center rounded-sm transition-colors",
                    layout === "list"
                      ? "bg-surface-3 text-foreground"
                      : "text-foreground-muted hover:text-foreground",
                  )}
                  onClick={() => updateLayout("list")}
                  title="List view"
                  type="button"
                >
                  <List aria-hidden="true" className="size-3.5" />
                </button>
              </div>
            </div>
          </div>

          {mutationError ? (
            <p className="text-xs text-danger" role="alert">
              {mutationError}
            </p>
          ) : null}

          {isLoading ? (
            <CatalogueGridSkeleton count={12} />
          ) : hasError ? (
            <CatalogueEmptyState
              action={
                <Link
                  className={buttonVariants({
                    size: "sm",
                    variant: "secondary",
                  })}
                  href="/library"
                >
                  Try again
                </Link>
              }
              description="Your library could not be loaded right now."
              title="Library unavailable"
            />
          ) : pageData.items.length === 0 ? (
            <CatalogueEmptyState
              action={
                hasActiveFilters ? (
                  <Button
                    onClick={() => {
                      setQueryInput("");
                      applyFilters({
                        page: 1,
                        query: "",
                        sort: "updated",
                        view: "all",
                      });
                    }}
                    size="sm"
                    variant="secondary"
                  >
                    Show all titles
                  </Button>
                ) : (
                  <Link
                    className={buttonVariants({
                      size: "sm",
                      variant: "primary",
                    })}
                    href="/browse"
                  >
                    Browse Catalogue
                  </Link>
                )
              }
              description={
                hasActiveFilters
                  ? "No titles matched this view or search."
                  : "Track games, movies, or shows from any title page to build your personal library."
              }
              title={
                hasActiveFilters
                  ? "No matching titles"
                  : "Your library is empty"
              }
            />
          ) : (
            <div className="space-y-6">
              {layout === "grid" ? (
                <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                  {pageData.items.map((entry) => (
                    <LibraryTitleCard
                      entry={entry}
                      isPending={pendingEntryId === entry.id}
                      key={entry.id}
                      onRemove={(entryId) => {
                        void handleRemoveEntry(entryId);
                      }}
                      onSetStatus={(entryId, nextStatus) => {
                        void handleSetStatus(entryId, nextStatus);
                      }}
                      onToggleOwned={(entryId) => {
                        void handleToggleOwned(entryId);
                      }}
                      showKind={
                        filters.view === "all" || filters.view === "upcoming"
                      }
                    />
                  ))}
                </div>
              ) : (
                <div className="divide-y divide-border-subtle border-y border-border-subtle">
                  {pageData.items.map((entry) => (
                    <LibraryTitleRow
                      entry={entry}
                      isPending={pendingEntryId === entry.id}
                      key={entry.id}
                      onRemove={(entryId) => {
                        void handleRemoveEntry(entryId);
                      }}
                      onSetStatus={(entryId, nextStatus) => {
                        void handleSetStatus(entryId, nextStatus);
                      }}
                      onToggleOwned={(entryId) => {
                        void handleToggleOwned(entryId);
                      }}
                    />
                  ))}
                </div>
              )}

              {pageData.totalPages > 1 ? (
                <nav
                  aria-label="Library pagination"
                  className="flex items-center justify-between border-t border-border-subtle pt-5"
                >
                  <Button
                    disabled={pageData.page <= 1}
                    onClick={() =>
                      applyFilters({ ...filters, page: pageData.page - 1 })
                    }
                    size="sm"
                    variant="secondary"
                  >
                    <ChevronLeft aria-hidden="true" className="size-3.5" />
                    <span>Previous</span>
                  </Button>

                  <span className="text-xs text-foreground-muted tabular-nums">
                    Page {pageData.page} of {pageData.totalPages}
                  </span>

                  <Button
                    disabled={pageData.page >= pageData.totalPages}
                    onClick={() =>
                      applyFilters({ ...filters, page: pageData.page + 1 })
                    }
                    size="sm"
                    variant="secondary"
                  >
                    <span>Next</span>
                    <ChevronRight aria-hidden="true" className="size-3.5" />
                  </Button>
                </nav>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
