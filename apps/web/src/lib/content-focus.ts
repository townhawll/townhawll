import type { ContentFocus } from "@townhawll/profile";

import {
  buildBrowseHref,
  parseBrowseSearchParams,
  sanitizeBrowseFiltersForScope,
  type BrowseRawSearchParams,
} from "../components/browse/browse-helpers";
import type { BrowseFilterState } from "../components/browse/browse-types";
import type { CatalogueMediaKind } from "../components/catalogue/catalogue-types";
import type { HomeContentFocus } from "../components/home/home-types";
import {
  getAvailableSearchFilters,
  parseSearchFilter,
  PRODUCTION_SUPPORTED_FILTERS,
} from "../components/search/search-helpers";
import type { SearchFilter } from "../components/search/search-types";

export type DirectoryContentFilter = "ALL" | "SCREEN" | CatalogueMediaKind;

export const CONTENT_FOCUS_OPTIONS: ReadonlyArray<{
  description: string;
  label: string;
  value: ContentFocus;
}> = [
  {
    description: "Start with games.",
    label: "Games",
    value: "GAMES",
  },
  {
    description: "Start with movies and shows.",
    label: "Movies & shows",
    value: "SCREEN",
  },
  {
    description: "Explore everything.",
    label: "Both",
    value: "BOTH",
  },
] as const;

export const DIRECTORY_CONTENT_OPTIONS: ReadonlyArray<{
  label: string;
  title?: string | undefined;
  value: DirectoryContentFilter;
}> = [
  { label: "All", value: "ALL" },
  { label: "Games", value: "GAME" },
  { label: "Screen", title: "Movies and Shows", value: "SCREEN" },
  { label: "Movies", value: "MOVIE" },
  { label: "Shows", value: "SERIES" },
] as const;

export function getDefaultHomeFocus(
  savedFocus?: ContentFocus | null,
): HomeContentFocus {
  if (savedFocus === "GAMES") return "games";
  if (savedFocus === "SCREEN") return "screen";
  return "all";
}

export function resolveInitialHomeFocus(
  requestedFocus?: string | null,
  savedFocus?: ContentFocus | null,
): HomeContentFocus {
  const normalized = requestedFocus?.trim().toLowerCase();
  if (
    normalized === "all" ||
    normalized === "games" ||
    normalized === "screen"
  ) {
    return normalized;
  }

  return getDefaultHomeFocus(savedFocus);
}

export function getDefaultSearchFilter(
  savedFocus?: ContentFocus | null,
): SearchFilter {
  if (savedFocus === "GAMES") return "games";
  if (savedFocus === "SCREEN") return "screen";
  return "all";
}

export function resolveInitialSearchFilter(
  requestedType?: string | null,
  savedFocus?: ContentFocus | null,
  supportedFilters: readonly SearchFilter[] = PRODUCTION_SUPPORTED_FILTERS,
): SearchFilter {
  const available = getAvailableSearchFilters(supportedFilters);
  const normalized = requestedType?.trim().toLowerCase();

  if (normalized) {
    const explicit = available.find((option) => option.value === normalized);
    if (explicit) return explicit.value;
  }

  const preferred = getDefaultSearchFilter(savedFocus);
  return parseSearchFilter(preferred, supportedFilters);
}

export function getDefaultBrowseTypes(
  savedFocus?: ContentFocus | null,
): CatalogueMediaKind[] {
  if (savedFocus === "GAMES") return ["GAME"];
  if (savedFocus === "SCREEN") return ["MOVIE", "SERIES"];
  return [];
}

function hasExplicitTypeParam(raw: string | string[] | undefined): boolean {
  if (typeof raw === "string") return raw.trim().length > 0;
  if (Array.isArray(raw)) return raw.some((item) => item.trim().length > 0);
  return false;
}

function hasTypeSpecificBrowseParams(params: BrowseRawSearchParams): boolean {
  const gameSpecific =
    params.platform ??
    params.mode ??
    params.gameType ??
    params.developer ??
    params.publisher;
  const screenSpecific =
    params.anime ??
    params.runtime ??
    params.seriesStatus ??
    params.provider ??
    params.language ??
    params.country;

  return Boolean(gameSpecific || screenSpecific);
}

export function resolveInitialBrowseSearchParams(
  params: BrowseRawSearchParams,
  savedFocus?: ContentFocus | null,
): BrowseFilterState {
  const parsed = parseBrowseSearchParams(params);

  if (
    hasExplicitTypeParam(params.type) ||
    hasTypeSpecificBrowseParams(params)
  ) {
    return parsed;
  }

  const defaultTypes = getDefaultBrowseTypes(savedFocus);
  if (defaultTypes.length === 0) return parsed;

  return sanitizeBrowseFiltersForScope({
    ...parsed,
    types: defaultTypes,
  });
}

export function getDefaultDirectoryContentFilter(
  savedFocus?: ContentFocus | null,
): DirectoryContentFilter {
  if (savedFocus === "GAMES") return "GAME";
  if (savedFocus === "SCREEN") return "SCREEN";
  return "ALL";
}

export function parseDirectoryContentFilter(
  requestedType?: string | null,
): DirectoryContentFilter | null {
  const normalized = requestedType?.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "all") return "ALL";
  if (normalized === "game" || normalized === "games") return "GAME";
  if (normalized === "screen") return "SCREEN";
  if (normalized === "movie" || normalized === "movies") return "MOVIE";
  if (
    normalized === "series" ||
    normalized === "show" ||
    normalized === "shows"
  ) {
    return "SERIES";
  }
  return null;
}

export function resolveInitialDirectoryFilter(
  requestedType?: string | null,
  savedFocus?: ContentFocus | null,
): DirectoryContentFilter {
  return (
    parseDirectoryContentFilter(requestedType) ??
    getDefaultDirectoryContentFilter(savedFocus)
  );
}

export function serializeDirectoryFilterParam(
  filter: DirectoryContentFilter,
): string | null {
  switch (filter) {
    case "ALL":
      return "all";
    case "GAME":
      return "games";
    case "SCREEN":
      return "screen";
    case "MOVIE":
      return "movies";
    case "SERIES":
      return "shows";
  }
}

export function buildDirectoryHref(
  basePath: string,
  filter: DirectoryContentFilter,
  defaultFilter: DirectoryContentFilter = "ALL",
): string {
  if (filter === defaultFilter) return basePath;
  const serialized = serializeDirectoryFilterParam(filter);
  return serialized ? `${basePath}?type=${serialized}` : basePath;
}

export function getBrowseTypesForDirectoryFilter(
  filter: DirectoryContentFilter,
): CatalogueMediaKind[] {
  if (filter === "ALL") return [];
  if (filter === "SCREEN") return ["MOVIE", "SERIES"];
  return [filter];
}

export function matchesDirectoryContentFilter(
  supportedKinds: readonly CatalogueMediaKind[] | undefined,
  filter: DirectoryContentFilter,
): boolean {
  if (filter === "ALL" || !supportedKinds) return true;
  if (filter === "SCREEN") {
    return supportedKinds.some((kind) => kind === "MOVIE" || kind === "SERIES");
  }
  return supportedKinds.includes(filter);
}

export function buildDirectoryBrowseHref(
  partialState: Partial<BrowseFilterState>,
  filter: DirectoryContentFilter,
  savedFocus?: ContentFocus | null,
): string {
  const defaultTypes = getDefaultBrowseTypes(savedFocus);
  return buildBrowseHref(
    {
      ...partialState,
      types: getBrowseTypesForDirectoryFilter(filter),
    },
    "/browse",
    defaultTypes,
  );
}
