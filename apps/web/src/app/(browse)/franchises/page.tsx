import type { Metadata } from "next";

import { FranchisesDirectoryView } from "@/components/browse";
import { getDevFranchisesDirectory } from "@/components/browse/dev-browse-fixtures";
import {
  getDefaultDirectoryContentFilter,
  resolveInitialDirectoryFilter,
} from "@/lib/content-focus";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const metadata: Metadata = {
  title: "Franchises — TownHawll",
};

export default async function FranchisesPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ type?: string }>;
}>) {
  const [{ type }, savedFocus] = await Promise.all([
    searchParams,
    getCurrentSavedContentFocus(),
  ]);
  const isBackendAvailable = process.env.NODE_ENV !== "production";
  const franchises = isBackendAvailable ? getDevFranchisesDirectory() : [];
  const defaultContentFilter = getDefaultDirectoryContentFilter(savedFocus);
  const initialContentFilter = resolveInitialDirectoryFilter(type, savedFocus);

  return (
    <FranchisesDirectoryView
      defaultContentFilter={defaultContentFilter}
      franchises={franchises}
      initialContentFilter={initialContentFilter}
      isBackendAvailable={isBackendAvailable}
      savedFocus={savedFocus}
    />
  );
}
