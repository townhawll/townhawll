import { listPublicCollections } from "@townhawll/content/collection-discovery";
import Link from "next/link";
import { CollectionGrid } from "@/components/collections/collection-grid";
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
  const [homepage, curated] = await Promise.all([
    readPublicHomepage(db, { focus: initialFocus, limit: 12 }),
    listPublicCollections(
      db,
      { source: "EDITORIAL", sort: "updated", pageSize: 3 },
      session,
    ),
  ]);

  const data: HomepageCatalogueData = {
    comingSoon: homepage.comingSoon.map(toCatalogueTitleItem),
    discoverMore: homepage.discoverMore.map(toCatalogueTitleItem),
    hyped: homepage.hyped.map(toCatalogueTitleItem),
    recentlyReleased: homepage.recentlyReleased.map(toCatalogueTitleItem),
  };

  return (
    <>
      <HomeDiscoveryView
        data={data}
        defaultFocus={defaultFocus}
        initialFocus={initialFocus}
        isAuthenticated={Boolean(session?.user.id)}
      />
      {curated.items.length > 0 && (
        <section
          className="mx-auto mt-8 max-w-6xl space-y-4"
          aria-labelledby="curated-collections"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="curated-collections" className="text-xl font-semibold">
              TownHawll Curated Collections
            </h2>
            <Link
              className="text-sm text-foreground-secondary hover:underline"
              href="/collections/all?source=EDITORIAL"
            >
              View all
            </Link>
          </div>
          <CollectionGrid items={curated.items} />
        </section>
      )}
    </>
  );
}
