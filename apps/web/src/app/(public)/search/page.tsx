import type { Metadata } from "next";

import {
  DEV_SUPPORTED_FILTERS,
  EMPTY_SEARCH_RESULTS,
  PRODUCTION_SUPPORTED_FILTERS,
  SearchResultsView,
} from "@/components/search";
import { getDevSearchResults } from "@/components/search/dev-search-fixtures";
import {
  getDefaultSearchFilter,
  resolveInitialSearchFilter,
} from "@/lib/content-focus";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const metadata: Metadata = {
  title: "Search — TownHawll",
};

export default async function SearchPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ q?: string; type?: string }>;
}>) {
  const [{ q, type }, savedFocus] = await Promise.all([
    searchParams,
    getCurrentSavedContentFocus(),
  ]);
  const query = typeof q === "string" ? q : "";
  const isBackendAvailable = process.env.NODE_ENV !== "production";
  const supportedFilters = isBackendAvailable
    ? DEV_SUPPORTED_FILTERS
    : PRODUCTION_SUPPORTED_FILTERS;
  const defaultFilter = getDefaultSearchFilter(savedFocus);
  const filter = resolveInitialSearchFilter(type, savedFocus, supportedFilters);
  const results = isBackendAvailable
    ? getDevSearchResults(query, filter)
    : EMPTY_SEARCH_RESULTS;

  return (
    <SearchResultsView
      defaultFilter={defaultFilter}
      initialFilter={filter}
      initialQuery={query}
      isBackendAvailable={isBackendAvailable}
      key={`${query}::${filter}::${defaultFilter}`}
      results={results}
      supportedFilters={supportedFilters}
    />
  );
}
