import type { Metadata } from "next";

import { TitleDetailPage } from "@/components/title-detail";
import { getCurrentSession } from "@/lib/current-user";
import {
  getCanonicalTitleMetadata,
  resolveCanonicalTitleData,
  resolveTitleLibraryState,
} from "@/lib/public-title-route";

export const dynamic = "force-dynamic";

interface TitleRouteProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: TitleRouteProps): Promise<Metadata> {
  const { slug } = await params;
  return getCanonicalTitleMetadata(slug, "MOVIE");
}

export default async function MovieTitlePage({ params }: TitleRouteProps) {
  const [{ slug }, session] = await Promise.all([params, getCurrentSession()]);
  const data = await resolveCanonicalTitleData(slug, "MOVIE");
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
    />
  );
}
