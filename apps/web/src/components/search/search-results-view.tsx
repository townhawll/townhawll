"use client";

import { cn } from "@townhawll/ui";
import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  CatalogueEmptyState,
  CatalogueGrid,
  CatalogueGridSkeleton,
} from "@/components/catalogue";
import {
  buildGroupedSearchResults,
  buildSearchHref,
  countSearchResults,
  getAvailableSearchFilters,
  PRODUCTION_SUPPORTED_FILTERS,
} from "./search-helpers";
import { SearchResultRow } from "./search-result-row";
import type { SearchFilter, SearchResultsBundle } from "./search-types";

export interface SearchResultsViewProps {
  defaultFilter?: SearchFilter | undefined;
  hasError?: boolean | undefined;
  initialFilter: SearchFilter;
  initialQuery: string;
  isBackendAvailable: boolean;
  isLoading?: boolean | undefined;
  results: SearchResultsBundle;
  supportedFilters?: readonly SearchFilter[] | undefined;
}

export function SearchResultsView({
  defaultFilter = "all",
  hasError = false,
  initialFilter,
  initialQuery,
  isBackendAvailable,
  isLoading = false,
  results,
  supportedFilters = PRODUCTION_SUPPORTED_FILTERS,
}: SearchResultsViewProps) {
  const router = useRouter();
  const [queryInput, setQueryInput] = useState(initialQuery);
  const availableFilters = getAvailableSearchFilters(supportedFilters);
  const trimmedInitialQuery = initialQuery.trim();
  const totalCount = countSearchResults(results);
  const groups = buildGroupedSearchResults(results, initialFilter);

  function navigateToSearch(nextQuery: string, nextFilter: SearchFilter) {
    router.replace(buildSearchHref(nextQuery, nextFilter, defaultFilter), {
      scroll: false,
    });
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    navigateToSearch(queryInput, initialFilter);
  }

  return (
    <div className="space-y-6">
      <header className="space-y-4">
        <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          Search
        </h1>

        <form
          className="flex max-w-2xl items-center gap-2.5 rounded-md border border-border-default bg-surface-1 px-3 py-2 transition-colors duration-fast hover:border-border-strong focus-within:border-border-strong focus-within:ring-1 focus-within:ring-foreground/20"
          onSubmit={handleSubmit}
          role="search"
        >
          <Search
            aria-hidden="true"
            className="size-4 shrink-0 text-foreground-muted"
          />
          <input
            aria-label="Search TownHawll"
            className="search-command-input min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-foreground-muted focus:outline-none"
            enterKeyHint="search"
            inputMode="search"
            onChange={(event) => setQueryInput(event.target.value)}
            placeholder="Search TownHawll..."
            type="text"
            value={queryInput}
          />
          {queryInput ? (
            <button
              aria-label="Clear search input"
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-foreground-muted transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
              onClick={() => {
                setQueryInput("");
                navigateToSearch("", initialFilter);
              }}
              type="button"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          ) : null}
          <button
            className="inline-flex h-7 cursor-pointer items-center rounded-sm bg-accent px-3 text-xs font-semibold text-accent-foreground transition-colors duration-fast hover:bg-accent-hover"
            type="submit"
          >
            Search
          </button>
        </form>

        {isBackendAvailable ? (
          <div
            aria-label="Search type filters"
            className="no-scrollbar flex items-center gap-6 overflow-x-auto border-b border-border-subtle"
            role="tablist"
          >
            {availableFilters.map((option) => {
              const active = initialFilter === option.value;
              return (
                <button
                  aria-selected={active}
                  className={cn(
                    "relative shrink-0 cursor-pointer pb-2.5 text-sm font-medium transition-colors duration-fast",
                    active
                      ? "text-foreground"
                      : "text-foreground-muted hover:text-foreground-secondary",
                  )}
                  key={option.value}
                  onClick={() => navigateToSearch(queryInput, option.value)}
                  role="tab"
                  type="button"
                >
                  <span>{option.label}</span>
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
        ) : null}
      </header>

      {!isBackendAvailable ? (
        <CatalogueEmptyState
          description="Public catalogue search will become available once the search read layer is connected."
          title="Search is not connected yet"
        />
      ) : hasError ? (
        <CatalogueEmptyState
          description="Something went wrong while loading search results. Please try again."
          title="Unable to complete search"
        />
      ) : isLoading ? (
        <CatalogueGridSkeleton count={10} />
      ) : !trimmedInitialQuery ? (
        <CatalogueEmptyState
          description="Enter a title, person, user, or collection name above."
          title="Search TownHawll"
        />
      ) : totalCount === 0 ? (
        <CatalogueEmptyState
          description={`No published results matched "${trimmedInitialQuery}".`}
          title="No results found"
        />
      ) : (
        <div className="space-y-8">
          {groups.map((group) => {
            if (group.key === "titles") {
              const titleItems = results.titles.map((entry) => entry.item);
              return (
                <section
                  aria-labelledby="search-titles-heading"
                  className="space-y-3"
                  key={group.key}
                >
                  {initialFilter === "all" ? (
                    <h2
                      className="text-lg font-semibold tracking-tight text-foreground"
                      id="search-titles-heading"
                    >
                      {group.label}
                    </h2>
                  ) : null}
                  <CatalogueGrid
                    items={titleItems}
                    showKind={initialFilter !== "games"}
                  />
                </section>
              );
            }

            return (
              <section
                aria-labelledby={`search-${group.key}-heading`}
                className="space-y-3"
                key={group.key}
              >
                {initialFilter === "all" ? (
                  <h2
                    className="text-lg font-semibold tracking-tight text-foreground"
                    id={`search-${group.key}-heading`}
                  >
                    {group.label}
                  </h2>
                ) : null}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {group.items.map((item) => (
                    <div
                      className="rounded-md border border-border-subtle bg-surface-1 p-1"
                      key={item.id}
                    >
                      <SearchResultRow result={item} />
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
