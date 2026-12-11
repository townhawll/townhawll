import {
  listBookmarkedCollections,
  listCreatedCollectionCards,
} from "@townhawll/content/collection-discovery";
import { db } from "@townhawll/db";
import { cn } from "@townhawll/ui";
import type { Metadata } from "next";
import Link from "next/link";

import {
  CollectionCardMenu,
  SavedCollectionButton,
} from "@/components/collections/collection-card-actions";
import { OpenCollectionEditor } from "@/components/collections/collection-editor";
import { CollectionGrid } from "@/components/collections/collection-grid";
import { CollectionListControls } from "@/components/collections/collection-list-controls";
import {
  CollectionNavigation,
  CollectionPagination,
  readCollectionPage,
  type CollectionSearchParams,
} from "@/components/collections/collection-list-layout";
import {
  getCurrentSession,
  requireCurrentOnboardedUser,
} from "@/lib/current-user";

export const metadata: Metadata = {
  title: "My Collections — TownHawll",
  robots: { index: false },
};
const base = "/collections/my-collections";

export default async function MyCollectionsPage({
  searchParams,
}: {
  searchParams: Promise<CollectionSearchParams>;
}) {
  await requireCurrentOnboardedUser(base);
  const [search, session] = await Promise.all([
    searchParams,
    getCurrentSession(),
  ]);
  const saved = search.tab === "saved";
  const query =
    typeof search.q === "string" ? search.q.slice(0, 150).trim() : "";
  const input = { query, page: readCollectionPage(search.page), pageSize: 12 };
  const result = saved
    ? await listBookmarkedCollections(db, session, input)
    : await listCreatedCollectionCards(db, session, input);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <CollectionNavigation current="my-collections" signedIn />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">
          My Collections
        </h1>
        <OpenCollectionEditor />
      </header>
      <nav
        className="flex gap-5 border-b border-border-subtle"
        aria-label="My collection sections"
      >
        {(["created", "saved"] as const).map((tab) => (
          <Link
            key={tab}
            href={tab === "created" ? base : `${base}?tab=saved`}
            aria-current={saved === (tab === "saved") ? "page" : undefined}
            className={cn(
              "border-b px-1 py-2 text-sm capitalize",
              saved === (tab === "saved")
                ? "border-foreground font-semibold"
                : "border-transparent text-foreground-secondary",
            )}
          >
            {tab}
          </Link>
        ))}
      </nav>
      <CollectionListControls
        key={`${saved}:${query}`}
        base={base}
        query={query}
        showFilters={false}
        {...(saved ? { tab: "saved" } : {})}
      />
      <CollectionGrid
        items={result.items}
        showVisibility={!saved}
        empty={
          query
            ? "No collections match your search."
            : saved
              ? "Save collections from their detail pages to revisit them here."
              : "You haven’t created a collection yet."
        }
        manage={(item) =>
          saved ? (
            <SavedCollectionButton id={item.id} name={item.name} />
          ) : (
            <CollectionCardMenu collection={item} />
          )
        }
      />
      <CollectionPagination base={base} query={search} {...result} />
    </div>
  );
}
