import type { Metadata } from "next";

import {
  MyLibraryView,
  parseLibraryStatusParam,
  resolveInitialLibraryTab,
  sanitizeLibraryFilterState,
} from "@/components/library";
import { getDevLibraryEntries } from "@/components/library/dev-library-fixtures";
import { requireCurrentOnboardedUser } from "@/lib/current-user";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { follow: false, index: false },
  title: "My Library — TownHawll",
};

function parsePositiveInt(raw?: string): number {
  if (!raw) return 1;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

export default async function LibraryPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{
    owned?: string;
    page?: string;
    q?: string;
    status?: string;
    tab?: string;
  }>;
}>) {
  await requireCurrentOnboardedUser("/library");

  const [{ owned, page, q, status, tab }, savedFocus] = await Promise.all([
    searchParams,
    getCurrentSavedContentFocus(),
  ]);

  const defaultTab = resolveInitialLibraryTab(undefined, savedFocus);
  const initialTab = resolveInitialLibraryTab(tab, savedFocus);
  const initialFilters = sanitizeLibraryFilterState({
    ownedOnly: owned === "1" || owned === "true",
    page: parsePositiveInt(page),
    query: typeof q === "string" ? q : "",
    status: parseLibraryStatusParam(status),
    tab: initialTab,
  });

  const isBackendAvailable = process.env.NODE_ENV !== "production";
  const initialEntries = isBackendAvailable ? getDevLibraryEntries() : [];

  return (
    <MyLibraryView
      defaultTab={defaultTab}
      initialEntries={initialEntries}
      initialFilters={initialFilters}
      isBackendAvailable={isBackendAvailable}
    />
  );
}
