import {
  collectionDiscoverySchema,
  listPublicCollections,
} from "@townhawll/content/collection-discovery";
import { db } from "@townhawll/db";
import type { Metadata } from "next";

import { CollectionGrid } from "@/components/collections/collection-grid";
import { CollectionListControls } from "@/components/collections/collection-list-controls";
import {
  CollectionNavigation,
  CollectionPagination,
  readCollectionPage,
  type CollectionSearchParams,
} from "@/components/collections/collection-list-layout";
import { getCurrentSession } from "@/lib/current-user";

export const metadata: Metadata = { title: "All Collections — TownHawll" };

export default async function AllCollectionsPage({
  searchParams,
}: {
  searchParams: Promise<CollectionSearchParams>;
}) {
  const [search, session] = await Promise.all([
    searchParams,
    getCurrentSession(),
  ]);
  const query =
    typeof search.q === "string" ? search.q.slice(0, 150).trim() : "";
  const kind = collectionDiscoverySchema.shape.kind.safeParse(search.kind).data;
  const source = collectionDiscoverySchema.shape.source.safeParse(
    search.source,
  ).data;
  const sort =
    collectionDiscoverySchema.shape.sort.safeParse(search.sort).data ??
    "created";
  const result = await listPublicCollections(
    db,
    {
      query,
      kind,
      sort,
      source,
      page: readCollectionPage(search.page),
      pageSize: 12,
    },
    session,
  );
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <CollectionNavigation current="all" signedIn={Boolean(session)} />
      <h1 className="text-3xl font-semibold tracking-tight">All Collections</h1>
      <CollectionListControls
        key={`${query}:${kind ?? ""}:${sort}:${source ?? ""}`}
        base="/collections/all"
        query={query}
        selectedKind={kind ?? "all"}
        selectedSort={sort}
        selectedSource={source ?? "all"}
      />
      <CollectionGrid
        items={result.items}
        empty="No public collections match these filters."
      />
      <CollectionPagination
        base="/collections/all"
        query={search}
        {...result}
      />
    </div>
  );
}
