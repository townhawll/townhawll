import type { SearchQueryFn, SearchResultsBundle } from "./search-types";

export const runPublicSearchQuery: SearchQueryFn = async (
  query,
  filter,
  signal,
) => {
  const params = new URLSearchParams();
  params.set("q", query);
  params.set("type", filter);

  const response = await fetch(`/api/search?${params.toString()}`, {
    method: "GET",
    signal,
  });

  if (!response.ok) {
    throw new Error(`Search request failed with status ${response.status}`);
  }

  return (await response.json()) as SearchResultsBundle;
};
