import {
  HomeDiscoveryView,
  type HomepageCatalogueData,
} from "@/components/home";
import {
  getDefaultHomeFocus,
  resolveInitialHomeFocus,
} from "@/lib/content-focus";
import { getCurrentSession } from "@/lib/current-user";
import { getCurrentSavedContentFocus } from "@/lib/public-nav-user";

const EMPTY_HOMEPAGE_DATA: HomepageCatalogueData = {
  comingSoon: [],
  discoverMore: [],
  hyped: [],
  recentlyReleased: [],
};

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

  return (
    <HomeDiscoveryView
      data={EMPTY_HOMEPAGE_DATA}
      defaultFocus={defaultFocus}
      initialFocus={initialFocus}
      isAuthenticated={Boolean(session?.user.id)}
    />
  );
}
