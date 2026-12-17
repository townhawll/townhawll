import type { Metadata } from "next";

import { TitleDetailPage } from "@/components/title-detail";
import type { TitleReviewSearchParams } from "@/components/title-detail/title-reviews";
import {
  getCanonicalTitleMetadata,
  resolveCanonicalTitleData,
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
  return getCanonicalTitleMetadata(slug, "GAME");
}

export default async function GameTitlePage({
  params,
  searchParams,
}: TitleRouteProps) {
  const [data, reviewQuery] = await Promise.all([
    params.then(({ slug }) => resolveCanonicalTitleData(slug, "GAME")),
    searchParams,
  ]);
  return (
    <TitleDetailPage
      data={data}
      isLibraryBackendAvailable
      reviewQuery={reviewQuery}
    />
  );
}
