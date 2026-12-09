import type { Metadata } from "next";

import { TitleDetailPage } from "@/components/title-detail";
import { getCurrentSession } from "@/lib/current-user";
import {
  getCanonicalTitleMetadata,
  resolveCanonicalTitleData,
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
  return (
    <TitleDetailPage
      data={data}
      isAuthenticated={Boolean(session?.user.id)}
      isLibraryBackendAvailable={process.env.NODE_ENV !== "production"}
    />
  );
}
