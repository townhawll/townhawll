import type { Metadata } from "next";

import {
  getCanonicalTitleMetadata,
  resolveCanonicalTitleData,
} from "@/lib/public-title-route";

export const dynamic = "force-dynamic";

interface TitleAliasRouteProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: TitleAliasRouteProps): Promise<Metadata> {
  const { slug } = await params;
  return getCanonicalTitleMetadata(slug);
}

export default async function ScreenTitleAliasPage({
  params,
}: TitleAliasRouteProps) {
  const { slug } = await params;
  await resolveCanonicalTitleData(slug);
  return null;
}
