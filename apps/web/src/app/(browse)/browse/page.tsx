import type { Metadata } from "next";

import {
  BrowseCatalogueView,
  type BrowseRawSearchParams,
} from "@/components/browse";
import {
  getDefaultBrowseTypes,
  resolveInitialBrowseSearchParams,
} from "@/lib/content-focus";
import { browsePublicDirectory } from "@/lib/public-browse";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const dynamic = "force-dynamic";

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
  const result = await browsePublicDirectory(filters);

  return (
    <BrowseCatalogueView
      defaultTypes={defaultTypes}
      initialFilters={filters}
      result={result}
    />
  );
}
