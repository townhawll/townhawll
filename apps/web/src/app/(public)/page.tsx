import { getOnboardingProfile } from "@townhawll/profile/repository";

import {
  HomeDiscoveryView,
  resolveInitialContentFocus,
  type HomepageCatalogueData,
} from "@/components/home";
import { getCurrentSession } from "@/lib/current-user";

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
  const [{ focus }, session] = await Promise.all([
    searchParams,
    getCurrentSession(),
  ]);

  const onboardingProfile = session?.user.id
    ? await getOnboardingProfile(session.user.id)
    : null;

  const initialFocus = resolveInitialContentFocus(
    focus,
    onboardingProfile?.profile?.contentFocus,
  );

  return (
    <HomeDiscoveryView
      data={EMPTY_HOMEPAGE_DATA}
      initialFocus={initialFocus}
      isAuthenticated={Boolean(session?.user.id)}
    />
  );
}
