import type { Metadata } from "next";

import { CategoriesDirectoryView } from "@/components/browse";
import {
  getDefaultDirectoryContentFilter,
  resolveInitialDirectoryFilter,
} from "@/lib/content-focus";
import { getPublicCategoriesDirectory } from "@/lib/public-browse";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Categories — TownHawll",
};

export default async function CategoriesPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ type?: string }>;
}>) {
  const [{ type }, savedFocus, categories] = await Promise.all([
    searchParams,
    getCurrentSavedContentFocus(),
    getPublicCategoriesDirectory(),
  ]);
  const defaultContentFilter = getDefaultDirectoryContentFilter(savedFocus);
  const initialContentFilter = resolveInitialDirectoryFilter(type, savedFocus);

  return (
    <CategoriesDirectoryView
      categories={categories}
      defaultContentFilter={defaultContentFilter}
      initialContentFilter={initialContentFilter}
      isBackendAvailable
      savedFocus={savedFocus}
    />
  );
}
