"use client";

import { Badge, Button } from "@townhawll/ui";
import {
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import type { CatalogueMediaKind } from "@/components/catalogue";
import { CatalogueEmptyState, CatalogueGrid } from "@/components/catalogue";
import { BrowseFilterPanel } from "./browse-filter-sidebar";
import {
  buildBrowseHref,
  countActiveBrowseFilters,
  createDefaultBrowseFilters,
  getAppliedBrowseChips,
  removeAppliedBrowseChip,
  sanitizeBrowseFiltersForScope,
} from "./browse-helpers";
import type {
  BrowseAppliedChip,
  BrowseFilterState,
  BrowsePageResult,
} from "./browse-types";

export interface BrowseCatalogueViewProps {
  defaultTypes?: readonly CatalogueMediaKind[] | undefined;
  initialFilters: BrowseFilterState;
  isLoading?: boolean | undefined;
  result: BrowsePageResult;
}

export function BrowseCatalogueView({
  defaultTypes = [],
  initialFilters,
  isLoading = false,
  result,
}: BrowseCatalogueViewProps) {
  const router = useRouter();
  const initialSerialized = buildBrowseHref(
    initialFilters,
    "/browse",
    defaultTypes,
  );
  const [prevSerialized, setPrevSerialized] = useState(initialSerialized);
  const [optimisticFilters, setOptimisticFilters] = useState<BrowseFilterState>(
    () => sanitizeBrowseFiltersForScope(initialFilters),
  );
  const [queryInput, setQueryInput] = useState(initialFilters.query);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);

  if (prevSerialized !== initialSerialized) {
    const synced = sanitizeBrowseFiltersForScope(initialFilters);
    setPrevSerialized(initialSerialized);
    setOptimisticFilters(synced);
    setQueryInput(synced.query);
  }

  const [draftFilters, setDraftFilters] =
    useState<BrowseFilterState>(initialFilters);
  const drawerRef = useRef<HTMLDialogElement>(null);

  const sanitizedInitial = optimisticFilters;
  const activeCount = countActiveBrowseFilters(sanitizedInitial);
  const appliedChips = getAppliedBrowseChips(sanitizedInitial, result.facets);

  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;

    if (isMobileDrawerOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isMobileDrawerOpen && dialog.open) {
      dialog.close();
    }
  }, [isMobileDrawerOpen]);

  function applyFilters(nextFilters: BrowseFilterState) {
    const cleaned = sanitizeBrowseFiltersForScope(nextFilters);
    setOptimisticFilters(cleaned);
    router.replace(buildBrowseHref(cleaned, "/browse", defaultTypes), {
      scroll: false,
    });
  }

  function handleResetFilters() {
    const reset = createDefaultBrowseFilters({ sort: sanitizedInitial.sort });
    setOptimisticFilters(reset);
    setQueryInput("");
    setDraftFilters(reset);
    setIsMobileDrawerOpen(false);
    router.replace(buildBrowseHref(reset, "/browse", defaultTypes), {
      scroll: false,
    });
  }

  function handleOpenMobileDrawer() {
    setDraftFilters(sanitizedInitial);
    setIsMobileDrawerOpen(true);
  }

  function handleApplyMobileDrawer() {
    setIsMobileDrawerOpen(false);
    applyFilters(draftFilters);
  }

  function handleQuerySubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    applyFilters({
      ...sanitizedInitial,
      page: 1,
      query: queryInput,
    });
  }

  function handleRemoveChip(chip: BrowseAppliedChip) {
    const next = removeAppliedBrowseChip(sanitizedInitial, chip);
    if (chip.key === "query") {
      setQueryInput("");
    }
    applyFilters(next);
  }

  const rangeStart =
    result.totalCount === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const rangeEnd = Math.min(result.page * result.pageSize, result.totalCount);

  return (
    <div className="space-y-5">
      <header className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-baseline gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Browse
            </h1>
            {result.isBackendAvailable && result.totalCount > 0 ? (
              <span className="text-xs text-foreground-muted tabular-nums">
                {rangeStart}–{rangeEnd} of {result.totalCount}
              </span>
            ) : null}
          </div>

          {result.isBackendAvailable ? (
            <form
              className="flex w-full items-center gap-2 rounded-lg border border-border-default bg-surface-1 px-3 py-1.5 transition-colors duration-fast hover:border-border-strong focus-within:border-border-strong focus-within:ring-1 focus-within:ring-foreground/20 sm:w-64"
              onSubmit={handleQuerySubmit}
              role="search"
            >
              <Search
                aria-hidden="true"
                className="size-3.5 shrink-0 text-foreground-muted"
              />
              <input
                aria-label="Filter by title"
                className="search-command-input min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-foreground-muted focus:outline-none sm:text-sm"
                enterKeyHint="search"
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Filter by title..."
                type="text"
                value={queryInput}
              />
              {queryInput ? (
                <button
                  aria-label="Clear title filter"
                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted hover:text-foreground"
                  onClick={() => {
                    setQueryInput("");
                    applyFilters({
                      ...sanitizedInitial,
                      page: 1,
                      query: "",
                    });
                  }}
                  type="button"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              ) : null}
            </form>
          ) : null}
        </div>
      </header>

      {!result.isBackendAvailable ? (
        <CatalogueEmptyState
          description="Published catalogue browsing and filters will appear here once the public catalogue read layer is connected."
          title="Catalogue browse is not connected yet"
        />
      ) : (
        <div className="lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start lg:gap-7 xl:grid-cols-[268px_minmax(0,1fr)]">
          {/* Desktop filter card */}
          <aside
            aria-label="Catalogue filters"
            className="hidden rounded-xl border border-border-default bg-surface-1 p-4 lg:block"
          >
            <BrowseFilterPanel
              facets={result.facets}
              onChange={applyFilters}
              onReset={handleResetFilters}
              state={sanitizedInitial}
            />
          </aside>

          {/* Main results area aligned with top of filter panel */}
          <div className="min-w-0 space-y-4">
            {/* Mobile drawer button + Active applied filter chips */}
            <div
              className={
                appliedChips.length === 0
                  ? "flex flex-wrap items-center gap-2 lg:hidden"
                  : "flex flex-wrap items-center gap-2"
              }
            >
              <Button
                className="shrink-0 lg:hidden"
                onClick={handleOpenMobileDrawer}
                size="sm"
                variant="secondary"
              >
                <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                <span>Filters</span>
                {activeCount > 0 ? (
                  <Badge variant="neutral">{activeCount}</Badge>
                ) : null}
              </Button>

              {appliedChips.length > 0 ? (
                <div aria-label="Active filters" className="contents">
                  {appliedChips.map((chip) => (
                    <button
                      aria-label={`Remove ${chip.groupLabel}: ${chip.label}`}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border-default bg-surface-2 px-2.5 py-1 text-xs text-foreground-secondary transition-colors duration-fast hover:border-border-strong hover:text-foreground"
                      key={`${chip.key}-${chip.value}`}
                      onClick={() => handleRemoveChip(chip)}
                      type="button"
                    >
                      <span className="text-foreground-muted">
                        {chip.groupLabel}:
                      </span>
                      <span className="font-medium text-foreground">
                        {chip.label}
                      </span>
                      <X
                        aria-hidden="true"
                        className="size-3 text-foreground-muted"
                      />
                    </button>
                  ))}

                  <button
                    className="cursor-pointer px-1.5 py-1 text-xs font-medium text-foreground-muted transition-colors duration-fast hover:text-foreground"
                    onClick={handleResetFilters}
                    type="button"
                  >
                    Clear all
                  </button>
                </div>
              ) : null}
            </div>

            {sanitizedInitial.types.length > 1 &&
            result.facets.multiSelect === false ? (
              <p className="rounded-md border border-border-subtle bg-surface-1 px-3 py-2 text-xs text-foreground-secondary">
                Combined Movies &amp; Shows browse filtering is not yet
                supported by the catalogue query—showing all types. Select
                Movies or Shows individually to narrow by type.
              </p>
            ) : null}

            {/* Poster grid reusing A2 CatalogueGrid -> TitleCard -> TitleArtwork */}
            <CatalogueGrid
              emptyAction={
                activeCount > 0 ? (
                  <Button
                    onClick={handleResetFilters}
                    size="sm"
                    variant="secondary"
                  >
                    Reset filters
                  </Button>
                ) : null
              }
              emptyDescription={
                activeCount > 0
                  ? "No titles matched your current filters. Try adjusting or clearing a filter."
                  : "No titles are available for this view."
              }
              emptyTitle="No matching titles"
              isLoading={isLoading}
              items={result.items}
              showKind
              skeletonCount={18}
              titleLines={1}
            />

            {/* Pagination */}
            {result.totalPages > 1 ? (
              <nav
                aria-label="Browse pagination"
                className="flex items-center justify-between border-t border-border-subtle pt-5"
              >
                <Button
                  disabled={result.page <= 1}
                  onClick={() =>
                    applyFilters({
                      ...sanitizedInitial,
                      page: result.page - 1,
                    })
                  }
                  size="sm"
                  variant="secondary"
                >
                  <ChevronLeft aria-hidden="true" className="size-3.5" />
                  <span>Previous</span>
                </Button>

                <span className="text-xs text-foreground-muted tabular-nums">
                  Page {result.page} of {result.totalPages}
                </span>

                <Button
                  disabled={result.page >= result.totalPages}
                  onClick={() =>
                    applyFilters({
                      ...sanitizedInitial,
                      page: result.page + 1,
                    })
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
        </div>
      )}

      {/* Mobile & tablet filter drawer */}
      <dialog
        aria-label="Filter catalogue"
        className="fixed inset-y-0 right-0 z-50 m-0 h-dvh max-h-dvh w-full max-w-sm border-l border-border-default bg-surface-1 p-0 text-foreground backdrop:bg-black/75 open:flex open:flex-col"
        onCancel={(event) => {
          event.preventDefault();
          setIsMobileDrawerOpen(false);
        }}
        onClick={(event) => {
          if (event.target === drawerRef.current) {
            setIsMobileDrawerOpen(false);
          }
        }}
        ref={drawerRef}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3.5">
          <div className="flex items-center gap-2">
            <SlidersHorizontal
              aria-hidden="true"
              className="size-4 text-foreground-secondary"
            />
            <h2 className="text-sm font-semibold text-foreground">Filters</h2>
            {countActiveBrowseFilters(draftFilters) > 0 ? (
              <Badge variant="neutral">
                {countActiveBrowseFilters(draftFilters)}
              </Badge>
            ) : null}
          </div>

          <button
            aria-label="Close filters"
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-foreground-muted transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
            onClick={() => setIsMobileDrawerOpen(false)}
            type="button"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        <div className="dark-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
          <BrowseFilterPanel
            facets={result.facets}
            onChange={(next) => setDraftFilters(next)}
            onReset={handleResetFilters}
            showHeader={false}
            state={draftFilters}
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border-subtle bg-surface-1 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <Button
            className="flex-1"
            onClick={handleResetFilters}
            size="sm"
            variant="secondary"
          >
            Reset
          </Button>
          <Button
            className="flex-1"
            onClick={handleApplyMobileDrawer}
            size="sm"
            variant="primary"
          >
            Apply Filters
          </Button>
        </div>
      </dialog>
    </div>
  );
}
