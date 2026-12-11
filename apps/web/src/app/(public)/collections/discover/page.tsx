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
  const [featured, official, popular, recent] = await Promise.all([
    listPublicCollections(
      db,
      { source: "EDITORIAL", featured: true, sort: "updated", pageSize: 3 },
      session,
    ),
    listPublicCollections(
      db,
      { source: "EDITORIAL", featured: false, sort: "updated", pageSize: 6 },
      session,
    ),
    listPublicCollections(
      db,
      { source: "COMMUNITY", sort: "most-liked", pageSize: 6 },
      session,
    ),
    listPublicCollections(
      db,
      { source: "COMMUNITY", sort: "created", pageSize: 6 },
      session,
    ),
  ]);
  const sections = [
    {
      name: "Featured TownHawll Collections",
      id: "featured",
      items: featured.items,
      link: "/collections/all?source=EDITORIAL",
    },
    {
      name: "Official Collections",
      id: "official",
      items: official.items,
      link: "/collections/all?source=EDITORIAL",
    },
    {
      name: "Popular Community Collections",
      id: "popular",
      items: popular.items.filter(({ likeCount }) => likeCount > 0),
      link: "/collections/all?source=COMMUNITY&sort=most-liked",
    },
    {
      name: "Recently Created by the Community",
      id: "recent",
      items: recent.items,
      link: "/collections/all?source=COMMUNITY",
    },
  ].filter(({ items }) => items.length > 0);
  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <CollectionNavigation current="discover" signedIn={Boolean(session)} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Discover collections
        </h1>
        <Link
          href="/collections/all"
          className={buttonVariants({ size: "sm", variant: "secondary" })}
        >
          Browse all collections
        </Link>
      </header>
      {sections.map(({ name, id, items, link }) => (
        <section key={id} className="space-y-4" aria-labelledby={id}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id={id} className="text-xl font-semibold">
              {name}
            </h2>
            <Link
              href={link}
              className="text-xs text-foreground-secondary hover:underline"
            >
              View all
            </Link>
          </div>
          <CollectionGrid items={items} />
        </section>
      ))}
      {sections.length === 0 && (
        <CollectionGrid items={[]} empty="No public collections yet." />
      )}
    </div>
  );
}
