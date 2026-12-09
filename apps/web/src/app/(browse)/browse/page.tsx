import type { Metadata } from "next";

import {
  BrowseCatalogueView,
  EMPTY_BROWSE_RESULT,
  type BrowseRawSearchParams,
} from "@/components/browse";
import { getDevBrowseResult } from "@/components/browse/dev-browse-fixtures";
import {
  getDefaultBrowseTypes,
  resolveInitialBrowseSearchParams,
} from "@/lib/content-focus";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const metadata: Metadata = {
  title: "Browse Catalogue — TownHawll",
};

export default async function BrowsePage({
  searchParams,
}: Readonly<{
  searchParams: Promise<BrowseRawSearchParams>;
}>) {
  const [params, savedFocus] = await Promise.all([
    searchParams,
    getCurrentSavedContentFocus(),
  ]);
  const defaultTypes = getDefaultBrowseTypes(savedFocus);
  const filters = resolveInitialBrowseSearchParams(params, savedFocus);
  const isBackendAvailable = process.env.NODE_ENV !== "production";
  const result = isBackendAvailable
    ? getDevBrowseResult(filters)
    : EMPTY_BROWSE_RESULT;

  return (
    <BrowseCatalogueView
      defaultTypes={defaultTypes}
      initialFilters={filters}
      result={result}
    />
  );
}
