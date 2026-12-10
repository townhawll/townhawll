"use client";

import { Badge, Button, buttonVariants, cn } from "@townhawll/ui";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  PackageCheck,
  Search,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import {
  removeLibraryEntryAction,
  setGameOwnershipAction,
  setLibraryStatusAction,
} from "@/app/(authenticated)/library/actions";
import {
  CatalogueEmptyState,
  CatalogueGridSkeleton,
  formatCatalogueMetaParts,
  getCatalogueTitleHref,
  TitleArtwork,
} from "@/components/catalogue";
import { ReviewRatingBadge } from "@/components/title-detail/title-review-row";

import {
  buildLibraryHref,
  computeLibraryCounts,
  DEFAULT_LIBRARY_PAGE_SIZE,
  filterLibraryEntries,
  getAvailableStatusesForTitle,
  getContextualStatusFilters,
  isEntryActiveInLibrary,
  LIBRARY_STATUS_LABELS,
  LIBRARY_TABS,
  sanitizeLibraryFilterState,
} from "./library-helpers";
import type {
  LibraryContentTab,
  LibraryCounts,
  LibraryEntryItem,
  LibraryFilterState,
  LibraryTrackingStatus,
} from "./library-types";

export interface MyLibraryViewProps {
  defaultTab?: LibraryContentTab | undefined;
  hasError?: boolean | undefined;
  initialCounts?: LibraryCounts | undefined;
  initialEntries: readonly LibraryEntryItem[];
  initialFilters: LibraryFilterState;
  initialTotal?: number | undefined;
  isBackendAvailable: boolean;
  isLoading?: boolean | undefined;
}

interface LibraryCardMenuProps {
  entry: LibraryEntryItem;
  isPending: boolean;
  onRemove: (entryId: string) => void;
  onSetStatus: (entryId: string, status: LibraryTrackingStatus | null) => void;
  onToggleOwned: (entryId: string) => void;
}

function LibraryCardMenu({
  entry,
  isPending,
  onRemove,
  onSetStatus,
  onToggleOwned,
}: LibraryCardMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const availableStatuses = getAvailableStatusesForTitle(
    entry.item.kind,
    entry.isReleased,
  );

  return (
    <div className="relative" ref={containerRef}>
      <button
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label={`Manage ${entry.item.title}`}
        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border border-border-default bg-background/85 text-foreground-secondary transition-colors duration-fast hover:border-border-strong hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        disabled={isPending}
        onClick={() => setIsOpen((prev) => !prev)}
        ref={triggerRef}
        type="button"
      >
        <MoreHorizontal aria-hidden="true" className="size-4" />
      </button>

      {isOpen ? (
        <div
          aria-label={`Actions for ${entry.item.title}`}
          className="absolute right-0 z-50 mt-1 w-44 rounded-lg border border-border-default bg-surface-2 p-1 shadow-overlay"
          role="menu"
        >
          {availableStatuses.map((statusOption) => {
            const selected = entry.status === statusOption;
            return (
              <button
                aria-checked={selected}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors duration-fast",
                  selected
                    ? "bg-surface-3 text-foreground"
                    : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                )}
                key={statusOption}
                onClick={() => {
                  setIsOpen(false);
                  onSetStatus(entry.id, selected ? null : statusOption);
                }}
                role="menuitemradio"
                type="button"
              >
                <span>{LIBRARY_STATUS_LABELS[statusOption]}</span>
                {selected ? (
                  <Check aria-hidden="true" className="size-3.5" />
                ) : null}
              </button>
            );
          })}

          {entry.item.kind === "GAME" ? (
            <>
              <div className="my-1 border-t border-border-subtle" />
              <button
                aria-checked={entry.owned}
                className="flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
                onClick={() => {
                  setIsOpen(false);
                  onToggleOwned(entry.id);
                }}
                role="menuitemcheckbox"
                type="button"
              >
                <span className="flex items-center gap-1.5">
                  <PackageCheck aria-hidden="true" className="size-3.5" />
                  <span>Owned</span>
                </span>
                {entry.owned ? (
                  <Check
                    aria-hidden="true"
                    className="size-3.5 text-foreground"
                  />
                ) : null}
              </button>
            </>
          ) : null}

          <div className="my-1 border-t border-border-subtle" />
          <button
            className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-foreground-muted transition-colors duration-fast hover:bg-surface-hover hover:text-danger"
            onClick={() => {
              setIsOpen(false);
              onRemove(entry.id);
            }}
            role="menuitem"
            type="button"
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
            <span>Remove</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function MyLibraryView({
  defaultTab = "all",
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
  const [filters, setFilters] = useState<LibraryFilterState>(() =>
    sanitizeLibraryFilterState(initialFilters),
  );
  const [queryInput, setQueryInput] = useState(initialFilters.query);
  const [pendingEntryId, setPendingEntryId] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const serializedIncoming = `${buildLibraryHref(initialFilters, defaultTab)}|${initialEntries.map((e) => `${e.id}:${e.status}:${e.owned}:${e.rating?.category ?? ""}`).join(",")}`;
  const [prevSerialized, setPrevSerialized] = useState(serializedIncoming);
  if (prevSerialized !== serializedIncoming) {
    setPrevSerialized(serializedIncoming);
    setEntries([...initialEntries]);
    const synced = sanitizeLibraryFilterState(initialFilters);
    setFilters(synced);
    setQueryInput(synced.query);
  }

  const isServerPaged =
    initialCounts !== undefined && initialTotal !== undefined;
  const counts = initialCounts ?? computeLibraryCounts(entries);
  const contextualStatuses = getContextualStatusFilters(filters.tab);
  const showOwnedToggle = filters.tab === "all" || filters.tab === "games";
  const pageData = isServerPaged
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
    router.replace(buildLibraryHref(sanitized, defaultTab), { scroll: false });
  }

  async function handleSetStatus(
    entryId: string,
    nextStatus: LibraryTrackingStatus | null,
  ) {
    if (pendingEntryId) return;
    const previous = entries;
    setMutationError(null);
    setPendingEntryId(entryId);
    setEntries((prev) =>
      prev
        .map((entry) =>
          entry.id === entryId
            ? {
                ...entry,
                status: nextStatus,
                updatedAt: new Date().toISOString(),
              }
            : entry,
        )
        .filter(isEntryActiveInLibrary),
    );
    try {
      const result = await setLibraryStatusAction({
        titleId: entryId,
        status: nextStatus,
      });
      if (!result.ok) throw new Error(result.error);
      router.refresh();
    } catch (error) {
      setEntries(previous);
      setMutationError(
        error instanceof Error
          ? error.message
          : "Could not update library status.",
      );
    } finally {
      setPendingEntryId(null);
    }
  }

  async function handleToggleOwned(entryId: string) {
    if (pendingEntryId) return;
    const target = entries.find((e) => e.id === entryId);
    if (!target || target.item.kind !== "GAME") return;
    const nextOwned = !target.owned;
    const previous = entries;
    setMutationError(null);
    setPendingEntryId(entryId);
    setEntries((prev) =>
      prev
        .map((entry) =>
          entry.id === entryId
            ? {
                ...entry,
                owned: nextOwned,
                updatedAt: new Date().toISOString(),
              }
            : entry,
        )
        .filter(isEntryActiveInLibrary),
    );
    try {
      const result = await setGameOwnershipAction({
        owned: nextOwned,
        titleId: entryId,
      });
      if (!result.ok) throw new Error(result.error);
      router.refresh();
    } catch (error) {
      setEntries(previous);
      setMutationError(
        error instanceof Error
          ? error.message
          : "Could not update game ownership.",
      );
    } finally {
      setPendingEntryId(null);
    }
  }

  async function handleRemoveEntry(entryId: string) {
    if (pendingEntryId) return;
    const target = entries.find((e) => e.id === entryId);
    if (!target) return;
    const previous = entries;
    setMutationError(null);
    setPendingEntryId(entryId);
    setEntries((prev) => prev.filter((entry) => entry.id !== entryId));
    try {
      const result = await removeLibraryEntryAction({
        canOwn: target.item.kind === "GAME",
        titleId: entryId,
      });
      if (!result.ok) throw new Error(result.error);
      router.refresh();
    } catch (error) {
      setEntries(previous);
      setMutationError(
        error instanceof Error
          ? error.message
          : "Could not remove library entry.",
      );
    } finally {
      setPendingEntryId(null);
    }
  }

  const tabCountMap: Record<LibraryContentTab, number> = {
    all: counts.all,
    games: counts.games,
    movies: counts.movies,
    screen: counts.screen,
    shows: counts.shows,
  };

  const hasActiveFilters =
    filters.status !== null ||
    filters.ownedOnly ||
    filters.query.trim().length > 0;

  return (
    <div className="space-y-5">
      <header className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-baseline gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              My Library
            </h1>
            {isBackendAvailable ? (
              <span className="text-xs text-foreground-muted tabular-nums">
                {counts.all} {counts.all === 1 ? "title" : "titles"}
              </span>
            ) : null}
          </div>

          {isBackendAvailable ? (
            <form
              className="flex w-full items-center gap-2 rounded-lg border border-border-default bg-surface-1 px-3 py-1.5 transition-colors duration-fast hover:border-border-strong focus-within:border-border-strong focus-within:ring-1 focus-within:ring-foreground/20 sm:w-64"
              onSubmit={(event) => {
                event.preventDefault();
                applyFilters({
                  ...filters,
                  page: 1,
                  query: queryInput,
                });
              }}
              role="search"
            >
              <Search
                aria-hidden="true"
                className="size-3.5 shrink-0 text-foreground-muted"
              />
              <input
                aria-label="Search your library"
                className="search-command-input min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-foreground-muted focus:outline-none sm:text-sm"
                enterKeyHint="search"
                onChange={(event) => {
                  const nextVal = event.target.value;
                  setQueryInput(nextVal);
                  applyFilters({
                    ...filters,
                    page: 1,
                    query: nextVal,
                  });
                }}
                placeholder="Search your library..."
                type="text"
                value={queryInput}
              />
              {queryInput ? (
                <button
                  aria-label="Clear library search"
                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted hover:text-foreground"
                  onClick={() => {
                    setQueryInput("");
                    applyFilters({ ...filters, page: 1, query: "" });
                  }}
                  type="button"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              ) : null}
            </form>
          ) : null}
        </div>

        {isBackendAvailable ? (
          <div className="space-y-3">
            <div
              aria-label="Library content types"
              className="no-scrollbar flex items-center gap-6 overflow-x-auto border-b border-border-subtle"
              role="tablist"
            >
              {LIBRARY_TABS.map((tab) => {
                const active = filters.tab === tab.value;
                return (
                  <button
                    aria-selected={active}
                    className={cn(
                      "relative shrink-0 cursor-pointer pb-2.5 text-sm font-medium transition-colors duration-fast",
                      active
                        ? "text-foreground"
                        : "text-foreground-muted hover:text-foreground-secondary",
                    )}
                    key={tab.value}
                    onClick={() =>
                      applyFilters({
                        ...filters,
                        page: 1,
                        tab: tab.value,
                      })
                    }
                    role="tab"
                    type="button"
                  >
                    <span>
                      {tab.label}{" "}
                      <span className="text-xs text-foreground-muted tabular-nums">
                        ({tabCountMap[tab.value]})
                      </span>
                    </span>
                    {active ? (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                aria-pressed={filters.status === null && !filters.ownedOnly}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center rounded-md border px-2.5 text-xs font-medium transition-colors duration-fast",
                  filters.status === null && !filters.ownedOnly
                    ? "border-accent bg-accent text-accent-foreground"
                    : "border-border-default bg-surface-1 text-foreground-secondary hover:border-border-strong hover:text-foreground",
                )}
                onClick={() =>
                  applyFilters({
                    ...filters,
                    ownedOnly: false,
                    page: 1,
                    status: null,
                  })
                }
                type="button"
              >
                All statuses
              </button>

              {contextualStatuses.map((statusOption) => {
                const active = filters.status === statusOption;
                const count = counts.byStatus[statusOption] ?? 0;
                return (
                  <button
                    aria-pressed={active}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors duration-fast",
                      active
                        ? "border-accent bg-accent text-accent-foreground"
                        : "border-border-default bg-surface-1 text-foreground-secondary hover:border-border-strong hover:text-foreground",
                    )}
                    key={statusOption}
                    onClick={() =>
                      applyFilters({
                        ...filters,
                        page: 1,
                        status: active ? null : statusOption,
                      })
                    }
                    type="button"
                  >
                    <span>{LIBRARY_STATUS_LABELS[statusOption]}</span>
                    <span
                      className={cn(
                        "text-[11px] tabular-nums",
                        active
                          ? "text-accent-foreground/80"
                          : "text-foreground-muted",
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}

              {showOwnedToggle ? (
                <button
                  aria-pressed={filters.ownedOnly}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors duration-fast",
                    filters.ownedOnly
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-border-default bg-surface-1 text-foreground-secondary hover:border-border-strong hover:text-foreground",
                  )}
                  onClick={() =>
                    applyFilters({
                      ...filters,
                      ownedOnly: !filters.ownedOnly,
                      page: 1,
                    })
                  }
                  type="button"
                >
                  <PackageCheck aria-hidden="true" className="size-3.5" />
                  <span>Owned</span>
                  <span
                    className={cn(
                      "text-[11px] tabular-nums",
                      filters.ownedOnly
                        ? "text-accent-foreground/80"
                        : "text-foreground-muted",
                    )}
                  >
                    {counts.ownedGames}
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      {mutationError ? (
        <p
          className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
          role="alert"
        >
          {mutationError}
        </p>
      ) : null}

      {!isBackendAvailable ? (
        <CatalogueEmptyState
          action={
            <Link
              className={buttonVariants({ size: "sm", variant: "secondary" })}
              href="/browse"
            >
              Browse Catalogue
            </Link>
          }
          description="Your tracked games, movies, and shows will appear here once library tracking is connected."
          title="Library tracking is not connected yet"
        />
      ) : hasError ? (
        <CatalogueEmptyState
          description="We could not load your library right now. Please try again shortly."
          title="Unable to load library"
        />
      ) : isLoading ? (
        <CatalogueGridSkeleton count={12} />
      ) : pageData.items.length === 0 ? (
        <CatalogueEmptyState
          action={
            hasActiveFilters ? (
              <Button
                onClick={() => {
                  setQueryInput("");
                  applyFilters({
                    ownedOnly: false,
                    page: 1,
                    query: "",
                    status: null,
                    tab: filters.tab,
                  });
                }}
                size="sm"
                variant="secondary"
              >
                Reset filters
              </Button>
            ) : (
              <Link
                className={buttonVariants({ size: "sm", variant: "primary" })}
                href="/browse"
              >
                Browse Catalogue
              </Link>
            )
          }
          description={
            hasActiveFilters
              ? "No library entries matched your current search or filters."
              : "Track games, movies, or shows from any title page to build your library."
          }
          title={
            hasActiveFilters ? "No matching entries" : "Your library is empty"
          }
        />
      ) : (
        <div className="space-y-6">
          <div className="@container">
            <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4 sm:gap-y-6 @[420px]:grid-cols-3 @[600px]:grid-cols-4 @[820px]:grid-cols-5 @[1040px]:grid-cols-6">
              {pageData.items.map((entry) => {
                const href = getCatalogueTitleHref(
                  entry.item.kind,
                  entry.item.slug,
                );
                const metaParts = formatCatalogueMetaParts(entry.item, {
                  showKind: filters.tab === "all",
                });
                const isPending = pendingEntryId === entry.id;

                return (
                  <article className="min-w-0" key={entry.id}>
                    <div className="relative">
                      <Link
                        className="group block rounded-sm focus-visible:outline-none"
                        href={href}
                        title={entry.item.title}
                      >
                        <TitleArtwork
                          alt={
                            entry.item.artworkAlt?.trim() ||
                            `${entry.item.title} artwork`
                          }
                          aspectRatio="portrait"
                          className="transition-opacity duration-fast group-hover:opacity-90 group-focus-visible:ring-2 group-focus-visible:ring-accent group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background"
                          kind={entry.item.kind}
                          src={entry.item.artworkUrl}
                        />
                      </Link>

                      <div className="absolute top-2 right-2 z-10">
                        <LibraryCardMenu
                          entry={entry}
                          isPending={isPending}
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
                      </div>
                    </div>

                    <div className="mt-1.5 min-w-0 space-y-1">
                      <Link
                        className="block truncate text-[13px] font-medium leading-snug text-foreground transition-colors duration-fast hover:text-accent sm:text-sm"
                        href={href}
                        title={entry.item.title}
                      >
                        {entry.item.title}
                      </Link>

                      {metaParts.length > 0 ? (
                        <p className="truncate text-[11px] leading-tight text-foreground-muted sm:text-xs">
                          {metaParts.join(" · ")}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {entry.status ? (
                          <Badge variant="neutral">
                            {LIBRARY_STATUS_LABELS[entry.status]}
                          </Badge>
                        ) : null}
                        {entry.owned ? (
                          <Badge variant="neutral">Owned</Badge>
                        ) : null}
                      </div>
                      {entry.rating && (
                        <div className="flex">
                          <ReviewRatingBadge rating={entry.rating} />
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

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
  );
}
