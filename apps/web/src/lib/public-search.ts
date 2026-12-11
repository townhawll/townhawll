import {
  searchPublicCollections,
  type CollectionCard,
} from "@townhawll/content/collection-discovery";
import {
  searchPublicCatalogue,
  type PublicSearchInput,
} from "@townhawll/content/public-discovery";
import { db } from "@townhawll/db";
import { searchPublicProfiles } from "@townhawll/profile/public-profile";

import { EMPTY_SEARCH_RESULTS } from "@/components/search/search-helpers";
import type {
  SearchCollectionResult,
  SearchFilter,
  SearchResultsBundle,
} from "@/components/search/search-types";
import { toCatalogueTitleItem } from "@/lib/public-catalogue-adapters";
import { collectionHref } from "@/lib/collection-ui";

export async function searchPublic(
  input: PublicSearchInput,
  includeCollections = true,
) {
  const [catalogue, users, collections] = await Promise.all([
    searchPublicCatalogue(db, input),
    searchPublicProfiles(db, input),
    includeCollections ? searchPublicCollections(db, input) : [],
  ]);
  return { ...catalogue, users, collections };
}

function toSearchCollection(card: CollectionCard): SearchCollectionResult {
  return {
    kind: "collection",
    id: card.id,
    slug: card.slug,
    href: collectionHref(card.slug),
    name: card.name,
    description: card.description,
    coverUrl: card.coverUrl,
    creatorName:
      card.source === "EDITORIAL"
        ? "TownHawll · Official"
        : card.creator?.displayName,
    creatorUsername: card.creator?.username,
    itemCount: card.titleCount,
    likeCount: card.likeCount,
  };
}

export async function runPublicSearchBundle(
  query: string,
  filter: SearchFilter,
  limit = 24,
): Promise<SearchResultsBundle> {
  const trimmed = query.trim();
  if (!trimmed) {
    return EMPTY_SEARCH_RESULTS;
  }

  const boundedLimit = Math.min(Math.max(1, limit), 30);
  const input = { limit: boundedLimit, query: trimmed };
  if (filter === "collections") {
    return {
      ...EMPTY_SEARCH_RESULTS,
      collections: (await searchPublicCollections(db, input)).map(
        toSearchCollection,
      ),
    };
  }
  const raw = await searchPublic(input, filter === "all");

  const includeTitles =
    filter === "all" || filter === "games" || filter === "screen";
  const includePeople = filter === "all" || filter === "people";
  const includeUsers = filter === "all" || filter === "users";

  const titles = includeTitles
    ? raw.titles
        .filter((card) => {
          if (filter === "games") return card.kind === "GAME";
          if (filter === "screen") return card.kind !== "GAME";
          return true;
        })
        .map((card) => ({
          id: card.id,
          item: toCatalogueTitleItem(card),
          kind: "title" as const,
        }))
    : [];

  const people = includePeople
    ? raw.people.map((person) => ({
        href: null,
        id: person.id,
        imageUrl: person.imageUrl,
        kind: "person" as const,
        name: person.name,
      }))
    : [];

  const users = includeUsers
    ? raw.users.map((user) => ({
        avatarUrl: user.avatarUrl,
        displayName: user.displayName,
        id: user.userId,
        kind: "user" as const,
        username: user.username,
      }))
    : [];

  return {
    collections: raw.collections.map(toSearchCollection),
    people,
    titles,
    users,
  };
}
