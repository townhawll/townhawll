import { createLogger, serializeSafeError } from "@townhawll/observability";
import type { Metadata } from "next";

import {
  EMPTY_SEARCH_RESULTS,
  PRODUCTION_SUPPORTED_FILTERS,
  SearchResultsView,
  type SearchResultsBundle,
} from "@/components/search";
import {
  getDefaultSearchFilter,
  resolveInitialSearchFilter,
} from "@/lib/content-focus";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";
import { runPublicSearchBundle } from "@/lib/public-search";
import { getCurrentSession } from "@/lib/current-user";

const log = createLogger("web");

export const dynamic = "force-dynamic";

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
  const supportedFilters = PRODUCTION_SUPPORTED_FILTERS;
  const defaultFilter = getDefaultSearchFilter(savedFocus);
  const filter = resolveInitialSearchFilter(type, savedFocus, supportedFilters);

  let results: SearchResultsBundle = EMPTY_SEARCH_RESULTS;
  let hasError = false;

  try {
    results = await runPublicSearchBundle(
      query,
      filter,
      30,
      await getCurrentSession(),
    );
  } catch (error) {
    hasError = true;
    log.error(
      {
        error: serializeSafeError(error),
        event: "public.search_page.failed",
        filter,
      },
      "Public search page query failed",
    );
  }

  return (
    <SearchResultsView
      defaultFilter={defaultFilter}
      hasError={hasError}
      initialFilter={filter}
      initialQuery={query}
      isBackendAvailable
      key={`${query}::${filter}::${defaultFilter}`}
      results={results}
      supportedFilters={supportedFilters}
    />
  );
}
