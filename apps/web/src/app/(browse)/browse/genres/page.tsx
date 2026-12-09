import type { Metadata } from "next";

import { GenresDirectoryView } from "@/components/browse";
import {
  getDefaultDirectoryContentFilter,
  resolveInitialDirectoryFilter,
} from "@/lib/content-focus";
import { getPublicGenresDirectory } from "@/lib/public-browse";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Genres — TownHawll",
};

export default async function GenresPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ type?: string }>;
}>) {
  const [{ type }, savedFocus, genres] = await Promise.all([
    searchParams,
    getCurrentSavedContentFocus(),
    getPublicGenresDirectory(),
  ]);
  const defaultContentFilter = getDefaultDirectoryContentFilter(savedFocus);
  const initialContentFilter = resolveInitialDirectoryFilter(type, savedFocus);

  return (
    <GenresDirectoryView
      defaultContentFilter={defaultContentFilter}
      genres={genres}
      initialContentFilter={initialContentFilter}
      isBackendAvailable
      savedFocus={savedFocus}
    />
  );
}
