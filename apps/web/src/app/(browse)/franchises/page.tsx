import type { Metadata } from "next";

import { FranchisesDirectoryView } from "@/components/browse";
import {
  getDefaultDirectoryContentFilter,
  resolveInitialDirectoryFilter,
} from "@/lib/content-focus";
import { getPublicFranchisesDirectory } from "@/lib/public-browse";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Franchises — TownHawll",
};

export default async function FranchisesPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ type?: string }>;
}>) {
  const [{ type }, savedFocus, franchises] = await Promise.all([
    searchParams,
    getCurrentSavedContentFocus(),
    getPublicFranchisesDirectory(),
  ]);
  const defaultContentFilter = getDefaultDirectoryContentFilter(savedFocus);
  const initialContentFilter = resolveInitialDirectoryFilter(type, savedFocus);

  return (
    <FranchisesDirectoryView
      defaultContentFilter={defaultContentFilter}
      franchises={franchises}
      initialContentFilter={initialContentFilter}
      isBackendAvailable
      savedFocus={savedFocus}
    />
  );
}
