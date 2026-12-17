import type { CatalogueTitleItem } from "@/components/catalogue";

export type SearchFilter =
  "all" | "games" | "screen" | "people" | "users" | "collections";

export interface SearchFilterOption {
  enabled: boolean;
  label: string;
  value: SearchFilter;
}

export interface SearchTitleMatch {
  id: string;
  kind: "VERSION" | "EDITION" | "ADD_ON";
  name: string;
}

export interface SearchTitleResult {
  id: string;
  item: CatalogueTitleItem;
  kind: "title";
  matchedContent?: readonly SearchTitleMatch[] | undefined;
}

export interface SearchPersonResult {
  href?: string | null | undefined;
  id: string;
  imageUrl?: string | null | undefined;
  kind: "person";
  name: string;
  role?: string | null | undefined;
}

export interface SearchUserResult {
  avatarUrl?: string | null | undefined;
  displayName: string;
  id: string;
  kind: "user";
  username: string;
}

export interface SearchCollectionResult {
  collageUrls?: readonly string[] | undefined;
  coverUrl?: string | null | undefined;
  creatorName?: string | null | undefined;
  creatorUsername?: string | null | undefined;
  description?: string | null | undefined;
  href?: string | null | undefined;
  id: string;
  itemCount?: number | null | undefined;
  kind: "collection";
  likeCount?: number | undefined;
  name: string;
  slug?: string | undefined;
}

export type SearchResultItem =
  | SearchTitleResult
  | SearchPersonResult
  | SearchUserResult
  | SearchCollectionResult;

export interface SearchResultsBundle {
  collections: readonly SearchCollectionResult[];
  people: readonly SearchPersonResult[];
  titles: readonly SearchTitleResult[];
  users: readonly SearchUserResult[];
}

export interface SearchResultGroup {
  items: readonly SearchResultItem[];
  key: "titles" | "people" | "users" | "collections";
  label: string;
}

export type SearchBackendStatus =
  "idle" | "loading" | "ready" | "error" | "unavailable";

export type SearchQueryFn = (
  query: string,
  filter: SearchFilter,
  signal: AbortSignal,
) => Promise<SearchResultsBundle>;
