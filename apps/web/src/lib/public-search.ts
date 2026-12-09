import {
  searchPublicCatalogue,
  type PublicSearchInput,
} from "@townhawll/content/public-discovery";
import { db } from "@townhawll/db";
import { searchPublicProfiles } from "@townhawll/profile/public-profile";

import {
  EMPTY_SEARCH_RESULTS,
  type SearchFilter,
  type SearchResultsBundle,
} from "@/components/search";
import { toCatalogueTitleItem } from "@/lib/public-catalogue-adapters";

export async function searchPublic(input: PublicSearchInput) {
  const [catalogue, users] = await Promise.all([
    searchPublicCatalogue(db, input),
    searchPublicProfiles(db, input),
  ]);
  return { ...catalogue, users };
}

export async function runPublicSearchBundle(
  query: string,
  filter: SearchFilter,
  limit = 24,
): Promise<SearchResultsBundle> {
  const trimmed = query.trim();
  if (!trimmed || filter === "collections") {
    return EMPTY_SEARCH_RESULTS;
  }

  const boundedLimit = Math.min(Math.max(1, limit), 30);
  const raw = await searchPublic({ limit: boundedLimit, query: trimmed });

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
    collections: [],
    people,
    titles,
    users,
  };
}
