import type { Metadata } from "next";

import { CategoriesDirectoryView } from "@/components/browse";
import { getDevCategoriesDirectory } from "@/components/browse/dev-browse-fixtures";
import {
  getDefaultDirectoryContentFilter,
  resolveInitialDirectoryFilter,
} from "@/lib/content-focus";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const metadata: Metadata = {
  title: "Categories — TownHawll",
};

export default async function CategoriesPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ type?: string }>;
}>) {
  const [{ type }, savedFocus] = await Promise.all([
    searchParams,
    getCurrentSavedContentFocus(),
  ]);
  const isBackendAvailable = process.env.NODE_ENV !== "production";
  const categories = isBackendAvailable ? getDevCategoriesDirectory() : [];
  const defaultContentFilter = getDefaultDirectoryContentFilter(savedFocus);
  const initialContentFilter = resolveInitialDirectoryFilter(type, savedFocus);

  return (
    <CategoriesDirectoryView
      categories={categories}
      defaultContentFilter={defaultContentFilter}
      initialContentFilter={initialContentFilter}
      isBackendAvailable={isBackendAvailable}
      savedFocus={savedFocus}
    />
  );
}
