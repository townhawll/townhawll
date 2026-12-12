import { requireUser } from "@townhawll/auth/guards";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { publicProfileVisibility } from "@townhawll/profile/public-profile";
import { z } from "zod";

import { getCollectionCoverUrl } from "./collection-covers.ts";
import {
  collectionEngagementSelect,
  toCollectionEngagement,
} from "./collection-engagement.ts";
import {
  availableCollectionWhere,
  collectionViewerId,
  eligibleCollectionOwners,
  listOwnCollectionsSchema,
  readableCollectionWhere,
  publicCollectionWhere,
  publicCommunityCollectionWhere,
  shareableCollectionWhere,
  type CollectionLookup,
  type CollectionSession,
} from "./collections.ts";
import { canonicalIdSchema } from "./contracts.ts";
import { publicCatalogueVisibility } from "./public-catalogue.ts";
import {
  publicSearchSchema,
  textMatch,
  type PublicSearchInput,
} from "./public-discovery.ts";

export const collectionDiscoverySchema = listOwnCollectionsSchema.extend({
  query: z.string().trim().max(150).optional(),
  kind: z.enum(["GAME", "MOVIE", "SERIES", "ANIME"]).optional(),
  source: z.enum(["COMMUNITY", "EDITORIAL"]).optional(),
  featured: z.boolean().optional(),
  sort: z.enum(["created", "updated", "most-liked"]).default("created"),
});
export type CollectionDiscoveryInput = z.input<
  typeof collectionDiscoverySchema
>;
type Discovery = z.output<typeof collectionDiscoverySchema>;
const bookmarkedCollectionsSchema = collectionDiscoverySchema.pick({
  page: true,
  pageSize: true,
  query: true,
});

function cardSelect(session: CollectionSession) {
  const engagement = collectionEngagementSelect(session);
  return {
    ...engagement,
    _count: {
      select: {
        ...engagement._count.select,
        items: { where: { title: publicCatalogueVisibility } },
      },
    },
    id: true,
    slug: true,
    name: true,
    description: true,
    visibility: true,
    source: true,
    coverObjectKey: true,
    createdAt: true,
    updatedAt: true,
    owner: {
      select: {
        id: true,
        profile: {
          select: {
            username: true,
            displayName: true,
            onboardingCompletedAt: true,
          },
        },
      },
    },
  } satisfies Prisma.CollectionSelect;
}

function toCard(
  row: Prisma.CollectionGetPayload<{ select: ReturnType<typeof cardSelect> }>,
) {
  const profile = row.owner?.profile;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    visibility:
      row.source === "EDITORIAL" ? ("PUBLIC" as const) : row.visibility,
    source: row.source,
    coverUrl: getCollectionCoverUrl(row),
    creator:
      row.owner &&
      profile?.onboardingCompletedAt &&
      profile.username &&
      profile.displayName
        ? {
            id: row.owner.id,
            username: profile.username,
            displayName: profile.displayName,
          }
        : null,
    titleCount: row._count.items,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...toCollectionEngagement(row),
  };
}
export type CollectionCard = ReturnType<typeof toCard>;

export async function getCollectionCard(
  db: Pick<PrismaClient, "collection">,
  lookup: CollectionLookup,
  session: CollectionSession = null,
) {
  const row = await db.collection.findFirst({
    where: readableCollectionWhere(lookup, session),
    select: cardSelect(session),
  });
  return row ? { card: toCard(row), ownerId: row.owner?.id ?? null } : null;
}

function filters({
  query,
  kind,
}: Pick<Discovery, "query" | "kind">): Prisma.CollectionWhereInput {
  const text = query && textMatch(query);
  return {
    ...(text && { OR: [{ name: text }, { description: text }] }),
    ...(kind && {
      items: {
        some: {
          title: {
            ...publicCatalogueVisibility,
            ...(kind === "ANIME" ? { isAnime: true } : { type: kind }),
          },
        },
      },
    }),
  };
}

const recent: Prisma.CollectionOrderByWithRelationInput[] = [
  { createdAt: "desc" },
  { id: "asc" },
];
const orders = {
  created: recent,
  updated: [{ updatedAt: "desc" }, { id: "asc" }],
  "most-liked": [{ likes: { _count: "desc" } }, ...recent],
} satisfies Record<
  Discovery["sort"],
  Prisma.CollectionOrderByWithRelationInput[]
>;

async function listCards(
  db: PrismaClient,
  where: Prisma.CollectionWhereInput,
  { page, pageSize, sort }: Discovery,
  session: CollectionSession,
) {
  const [total, rows] = await db.$transaction(
    [
      db.collection.count({ where }),
      db.collection.findMany({
        where,
        orderBy: orders[sort],
        select: cardSelect(session),
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  return { items: rows.map(toCard), total, page, pageSize };
}

export function listPublicCollections(
  db: PrismaClient,
  input: CollectionDiscoveryInput = {},
  session: CollectionSession = null,
) {
  const query = collectionDiscoverySchema.parse(input);
  return listCards(
    db,
    {
      AND: [publicCollectionWhere(collectionViewerId(session)), filters(query)],
      ...(query.source && { source: query.source }),
      ...(query.featured !== undefined && { featured: query.featured }),
    },
    query,
    session,
  );
}

export function listPublicProfileCollections(
  db: PrismaClient,
  rawOwnerId: string,
  input: CollectionDiscoveryInput = {},
  session: CollectionSession = null,
) {
  const ownerId = canonicalIdSchema.parse(rawOwnerId);
  const query = collectionDiscoverySchema.parse(input);
  return listCards(
    db,
    {
      ...publicCommunityCollectionWhere(),
      ...filters(query),
      ownerId,
      owner: {
        ...publicProfileVisibility(collectionViewerId(session)).user,
        profile: {
          onboardingCompletedAt:
            publicProfileVisibility().onboardingCompletedAt,
          username: { not: null },
          displayName: { not: null },
          ...(collectionViewerId(session) !== ownerId && {
            activityPublic: true,
          }),
        },
      },
    },
    query,
    session,
  );
}

export function listCreatedCollectionCards(
  db: PrismaClient,
  session: CollectionSession,
  input: CollectionDiscoveryInput = {},
) {
  const { id: ownerId } = requireUser(session);
  const query = collectionDiscoverySchema.parse(input);
  return listCards(
    db,
    { ...availableCollectionWhere(), ...filters(query), ownerId },
    query,
    session,
  );
}

export async function listBookmarkedCollections(
  db: PrismaClient,
  session: CollectionSession,
  input: z.input<typeof bookmarkedCollectionsSchema> = {},
) {
  const { id: userId } = requireUser(session);
  const { page, pageSize, query } = bookmarkedCollectionsSchema.parse(input);
  const where = {
    userId,
    user: eligibleCollectionOwners(),
    collection: { AND: [shareableCollectionWhere(userId), filters({ query })] },
  };
  const [total, rows] = await db.$transaction(
    [
      db.collectionBookmark.count({ where }),
      db.collectionBookmark.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { collectionId: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { collection: { select: cardSelect(session) } },
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  return {
    items: rows.map(({ collection }) => toCard(collection)),
    total,
    page,
    pageSize,
  };
}

export async function searchPublicCollections(
  db: Pick<PrismaClient, "collection">,
  input: PublicSearchInput,
  session: CollectionSession = null,
) {
  const { query, limit } = publicSearchSchema.parse(input);
  if (!query) return [];
  const rows = await db.collection.findMany({
    where: {
      AND: [
        publicCollectionWhere(collectionViewerId(session)),
        filters({ query }),
      ],
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: limit,
    select: cardSelect(session),
  });
  return rows.map(toCard);
}
