import { listPublicCollections } from "@townhawll/content/collection-discovery";
import { db } from "@townhawll/db";
import { buttonVariants } from "@townhawll/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { CollectionGrid } from "@/components/collections/collection-grid";
import { CollectionNavigation } from "@/components/collections/collection-list-layout";
import { getCurrentSession } from "@/lib/current-user";

export const metadata: Metadata = { title: "Discover Collections — TownHawll" };

export default async function DiscoverCollectionsPage() {
  const session = await getCurrentSession();
  const [popular, recent] = await Promise.all([
    listPublicCollections(db, { sort: "most-liked", pageSize: 6 }, session),
    listPublicCollections(db, { sort: "created", pageSize: 6 }, session),
  ]);
  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <CollectionNavigation current="discover" signedIn={Boolean(session)} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Discover collections
          </h1>
          <p className="mt-2 text-sm text-foreground-secondary">
            Explore games, movies and shows curated by TownHawll members.
          </p>
        </div>
        <Link
          href="/collections/all"
          className={buttonVariants({ size: "sm", variant: "secondary" })}
        >
          Browse all collections
        </Link>
      </header>
      <section className="space-y-4" aria-labelledby="popular-collections">
        <div className="flex items-center justify-between gap-2">
          <h2 id="popular-collections" className="text-xl font-semibold">
            Popular Collections
          </h2>
          <Link
            href="/collections/all?sort=most-liked"
            className="text-xs text-foreground-secondary hover:underline"
          >
            View all
          </Link>
        </div>
        <CollectionGrid
          items={popular.items.filter(({ likeCount }) => likeCount > 0)}
          empty="No public collections have likes yet."
        />
      </section>
      <section className="space-y-4" aria-labelledby="recent-collections">
        <h2 id="recent-collections" className="text-xl font-semibold">
          Recently Created
        </h2>
        <CollectionGrid
          items={recent.items}
          empty="No public collections yet."
        />
      </section>
    </div>
  );
}
