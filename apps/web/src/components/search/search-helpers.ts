import { getCatalogueTitleHref } from "../catalogue/catalogue-format";
import type {
  SearchFilter,
  SearchFilterOption,
  SearchResultGroup,
  SearchResultItem,
  SearchResultsBundle,
} from "./search-types";

export const EMPTY_SEARCH_RESULTS: SearchResultsBundle = {
  collections: [],
  people: [],
  titles: [],
  users: [],
};

export const ALL_SEARCH_FILTER_DEFINITIONS: readonly Omit<
  SearchFilterOption,
  "enabled"
>[] = [
  { label: "All", value: "all" },
  { label: "Games", value: "games" },
  { label: "Screen", value: "screen" },
  { label: "People", value: "people" },
  { label: "Users", value: "users" },
  { label: "Collections", value: "collections" },
] as const;

export const PRODUCTION_SUPPORTED_FILTERS: readonly SearchFilter[] = [
  "all",
  "games",
  "screen",
];

export const DEV_SUPPORTED_FILTERS: readonly SearchFilter[] = [
  "all",
  "games",
  "screen",
  "people",
  "users",
  "collections",
];

export function getAvailableSearchFilters(
  supportedFilters: readonly SearchFilter[] = PRODUCTION_SUPPORTED_FILTERS,
): SearchFilterOption[] {
  const allowed = new Set<SearchFilter>(["all", ...supportedFilters]);
  return ALL_SEARCH_FILTER_DEFINITIONS.filter((def) =>
    allowed.has(def.value),
  ).map((def) => ({ ...def, enabled: true }));
}

export function parseSearchFilter(
  value?: string | null,
  supportedFilters: readonly SearchFilter[] = PRODUCTION_SUPPORTED_FILTERS,
): SearchFilter {
  const normalized = value?.trim().toLowerCase();
  const available = getAvailableSearchFilters(supportedFilters);
  const match = available.find((option) => option.value === normalized);
  return match ? match.value : "all";
}

export function buildSearchHref(
  query: string,
  filter: SearchFilter = "all",
  defaultFilter: SearchFilter = "all",
): string {
  const params = new URLSearchParams();
  const trimmedQuery = query.trim();
  if (trimmedQuery) {
    params.set("q", trimmedQuery);
  }
  if (filter !== defaultFilter) {
    params.set("type", filter);
  }
  const queryString = params.toString();
  return queryString ? `/search?${queryString}` : "/search";
}

export function getSearchResultHref(result: SearchResultItem): string | null {
  switch (result.kind) {
    case "title":
      return getCatalogueTitleHref(result.item.kind, result.item.slug);
    case "user":
      return `/u/${encodeURIComponent(result.username)}`;
    case "person":
    case "collection":
      return result.href?.trim() || null;
  }
}

export function filterSearchBundle(
  bundle: SearchResultsBundle,
  query: string,
  filter: SearchFilter,
): SearchResultsBundle {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return EMPTY_SEARCH_RESULTS;

  const includeTitles =
    filter === "all" || filter === "games" || filter === "screen";
  const includePeople = filter === "all" || filter === "people";
  const includeUsers = filter === "all" || filter === "users";
  const includeCollections = filter === "all" || filter === "collections";

  const titles = includeTitles
    ? bundle.titles.filter(({ item }) => {
        if (filter === "games" && item.kind !== "GAME") return false;
        if (
          filter === "screen" &&
          item.kind !== "MOVIE" &&
          item.kind !== "SERIES"
        ) {
          return false;
        }
        return item.title.toLowerCase().includes(trimmed);
      })
    : [];

  const people = includePeople
    ? bundle.people.filter(
        (person) =>
          person.name.toLowerCase().includes(trimmed) ||
          Boolean(person.role?.toLowerCase().includes(trimmed)),
      )
    : [];

  const users = includeUsers
    ? bundle.users.filter(
        (user) =>
          user.displayName.toLowerCase().includes(trimmed) ||
          user.username.toLowerCase().includes(trimmed),
      )
    : [];

  const collections = includeCollections
    ? bundle.collections.filter(
        (collection) =>
          collection.name.toLowerCase().includes(trimmed) ||
          Boolean(collection.creatorName?.toLowerCase().includes(trimmed)),
      )
    : [];

  return { collections, people, titles, users };
}

export function buildGroupedSearchResults(
  bundle: SearchResultsBundle,
  filter: SearchFilter,
  options: { perGroupLimit?: number } = {},
): SearchResultGroup[] {
  const limit = options.perGroupLimit;
  const slice = <T>(items: readonly T[]) =>
    typeof limit === "number" ? items.slice(0, limit) : [...items];

  const groups: SearchResultGroup[] = [];

  if (
    (filter === "all" || filter === "games" || filter === "screen") &&
    bundle.titles.length > 0
  ) {
    groups.push({
      items: slice(bundle.titles),
      key: "titles",
      label:
        filter === "games"
          ? "Games"
          : filter === "screen"
            ? "Screen"
            : "Titles",
    });
  }

  if ((filter === "all" || filter === "people") && bundle.people.length > 0) {
    groups.push({
      items: slice(bundle.people),
      key: "people",
      label: "People",
    });
  }

  if ((filter === "all" || filter === "users") && bundle.users.length > 0) {
    groups.push({
      items: slice(bundle.users),
      key: "users",
      label: "Users",
    });
  }

  if (
    (filter === "all" || filter === "collections") &&
    bundle.collections.length > 0
  ) {
    groups.push({
      items: slice(bundle.collections),
      key: "collections",
      label: "Collections",
    });
  }

  return groups;
}

export function countSearchResults(bundle: SearchResultsBundle): number {
  return (
    bundle.titles.length +
    bundle.people.length +
    bundle.users.length +
    bundle.collections.length
  );
}
