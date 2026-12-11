export function collectionHref(slug: string) {
  return `/collections/${encodeURIComponent(slug)}`;
}

export const collectionKinds = [
  { value: "all", label: "All content" },
  { value: "GAME", label: "Games" },
  { value: "MOVIE", label: "Movies" },
  { value: "SERIES", label: "Shows" },
  { value: "ANIME", label: "Anime" },
] as const;

export const collectionSorts = [
  { value: "created", label: "Recently created" },
  { value: "updated", label: "Recently updated" },
  { value: "most-liked", label: "Most liked" },
] as const;

export const collectionVisibilities = [
  { value: "PUBLIC", label: "Public" },
  { value: "PRIVATE", label: "Private" },
  { value: "UNLISTED", label: "Unlisted" },
] as const;

export type CollectionVisibility =
  (typeof collectionVisibilities)[number]["value"];

export function visibilityLabel(value: CollectionVisibility) {
  return collectionVisibilities.find((option) => option.value === value)?.label;
}

export const collectionSources = [
  { value: "all", label: "All collections" },
  { value: "EDITORIAL", label: "TownHawll collections" },
  { value: "COMMUNITY", label: "Community collections" },
] as const;
