import type { Metadata } from "next";

import { GenresDirectoryView } from "@/components/browse";
import { getDevGenresDirectory } from "@/components/browse/dev-browse-fixtures";
import {
  getDefaultDirectoryContentFilter,
  resolveInitialDirectoryFilter,
} from "@/lib/content-focus";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const metadata: Metadata = {
  title: "Genres — TownHawll",
};

export default async function GenresPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ type?: string }>;
}>) {
  const [{ type }, savedFocus] = await Promise.all([
    searchParams,
    getCurrentSavedContentFocus(),
  ]);
  const isBackendAvailable = process.env.NODE_ENV !== "production";
  const genres = isBackendAvailable ? getDevGenresDirectory() : [];
  const defaultContentFilter = getDefaultDirectoryContentFilter(savedFocus);
  const initialContentFilter = resolveInitialDirectoryFilter(type, savedFocus);

  return (
    <GenresDirectoryView
      defaultContentFilter={defaultContentFilter}
      genres={genres}
      initialContentFilter={initialContentFilter}
      isBackendAvailable={isBackendAvailable}
      savedFocus={savedFocus}
    />
  );
}
