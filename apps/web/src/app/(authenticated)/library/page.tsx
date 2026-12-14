import type { Metadata } from "next";

import {
  MyLibraryView,
  parseLibrarySortParam,
  parseLibraryViewParam,
  sanitizeLibraryFilterState,
} from "@/components/library";
import { requireCurrentOnboardedUser } from "@/lib/current-user";
import { loadUserLibraryPage } from "@/lib/library";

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
    sort?: string;
    status?: string;
    tab?: string;
    view?: string;
  }>;
}>) {
  await requireCurrentOnboardedUser("/library");

  const { owned, page, q, sort, status, tab, view } = await searchParams;

  const initialFilters = sanitizeLibraryFilterState({
    page: parsePositiveInt(page),
    query: typeof q === "string" ? q : "",
    sort: parseLibrarySortParam(sort),
    view: parseLibraryViewParam(view, tab, status, owned),
  });

  let data: Awaited<ReturnType<typeof loadUserLibraryPage>> | null = null;
  let hasError = false;
  try {
    data = await loadUserLibraryPage(initialFilters);
  } catch {
    hasError = true;
  }

  return (
    <MyLibraryView
      hasError={hasError}
      initialCounts={data?.counts}
      initialEntries={data?.items ?? []}
      initialFilters={initialFilters}
      initialTotal={data?.total}
      isBackendAvailable
    />
  );
}
