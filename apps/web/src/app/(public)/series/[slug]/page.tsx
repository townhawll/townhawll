import type { Metadata } from "next";

import { TitleDetailPage } from "@/components/title-detail";
import type { TitleReviewSearchParams } from "@/components/title-detail/title-reviews";
import { getCurrentSession } from "@/lib/current-user";
import {
  getCanonicalTitleMetadata,
  resolveCanonicalTitleData,
  resolveTitleLibraryState,
} from "@/lib/public-title-route";

export const dynamic = "force-dynamic";

interface TitleRouteProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<TitleReviewSearchParams>;
}

export async function generateMetadata({
  params,
}: TitleRouteProps): Promise<Metadata> {
  const { slug } = await params;
  return getCanonicalTitleMetadata(slug, "SERIES");
}

export default async function SeriesTitlePage({
  params,
  searchParams,
}: TitleRouteProps) {
  const [{ slug }, session, reviewQuery] = await Promise.all([
    params,
    getCurrentSession(),
    searchParams,
  ]);
  const data = await resolveCanonicalTitleData(slug, "SERIES");
  const isAuthenticated = Boolean(session?.user.id);
  const initialLibraryState = await resolveTitleLibraryState(
    data.id,
    isAuthenticated,
  );
  return (
    <TitleDetailPage
      data={data}
      initialLibraryState={initialLibraryState}
      isAuthenticated={isAuthenticated}
      isLibraryBackendAvailable
      reviewQuery={reviewQuery}
    />
  );
}
