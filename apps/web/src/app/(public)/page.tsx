import { readPublicHomepage } from "@townhawll/content/public-discovery";
import { db } from "@townhawll/db";

import {
  HomeDiscoveryView,
  type HomepageCatalogueData,
} from "@/components/home";
import {
  getDefaultHomeFocus,
  resolveInitialHomeFocus,
} from "@/lib/content-focus";
import { getCurrentSession } from "@/lib/current-user";
import { toCatalogueTitleItem } from "@/lib/public-catalogue-adapters";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ focus?: string }>;
}>) {
  const [{ focus }, session, savedFocus] = await Promise.all([
    searchParams,
    getCurrentSession(),
    getCurrentSavedContentFocus(),
  ]);

  const defaultFocus = getDefaultHomeFocus(savedFocus);
  const initialFocus = resolveInitialHomeFocus(focus, savedFocus);
  const homepage = await readPublicHomepage(db, {
    focus: initialFocus,
    limit: 12,
  });

  const data: HomepageCatalogueData = {
    comingSoon: homepage.comingSoon.map(toCatalogueTitleItem),
    discoverMore: homepage.discoverMore.map(toCatalogueTitleItem),
    hyped: homepage.hyped.map(toCatalogueTitleItem),
    recentlyReleased: homepage.recentlyReleased.map(toCatalogueTitleItem),
  };

  return (
    <HomeDiscoveryView
      data={data}
      defaultFocus={defaultFocus}
      initialFocus={initialFocus}
      isAuthenticated={Boolean(session?.user.id)}
    />
  );
}
