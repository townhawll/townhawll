import type {
  CatalogueMediaKind,
  CatalogueTitleItem,
} from "@/components/catalogue";

export type BrowseSortOption =
  "recent" | "upcoming" | "added" | "title-asc" | "title-desc";

export type BrowseGameMode =
  "SINGLE_PLAYER" | "MULTIPLAYER" | "CO_OP" | "MMO" | "SPLIT_SCREEN";

export type BrowseGameType =
  | "MAIN_GAME"
  | "DLC"
  | "EXPANSION"
  | "STANDALONE_EXPANSION"
  | "REMAKE"
  | "REMASTER"
  | "EDITION"
  | "BUNDLE"
  | "OTHER";

export type BrowseKeywordType = "KEYWORD" | "THEME" | "TAG";

export type BrowseRuntimeBucket = "under-90" | "90-to-140" | "over-140";

export type BrowseContentScope = "all" | "games" | "screen" | "mixed";

export interface BrowseFilterOption {
  count?: number | null | undefined;
  hint?: string | null | undefined;
  label: string;
  supportedKinds?: readonly CatalogueMediaKind[] | undefined;
  value: string;
}

export interface BrowseFacetGroupOptions {
  ageRatings: readonly BrowseFilterOption[];
  categories: readonly BrowseFilterOption[];
  countries: readonly BrowseFilterOption[];
  decades: readonly BrowseFilterOption[];
  developers: readonly BrowseFilterOption[];
  franchises: readonly BrowseFilterOption[];
  gameModes: readonly BrowseFilterOption[];
  gameTypes: readonly BrowseFilterOption[];
  genres: readonly BrowseFilterOption[];
  languages: readonly BrowseFilterOption[];
  multiSelect?: boolean | undefined;
  platforms: readonly BrowseFilterOption[];
  publishers: readonly BrowseFilterOption[];
  releaseStatuses: readonly BrowseFilterOption[];
  runtimeBuckets: readonly BrowseFilterOption[];
  seriesStatuses: readonly BrowseFilterOption[];
  supportedSorts: readonly BrowseSortOption[];
  supportsAnimeFilter: boolean;
  supportsSingleYear?: boolean | undefined;
  supportsYearRange?: boolean | undefined;
  watchProviders: readonly BrowseFilterOption[];
}

export interface BrowseFilterState {
  ageRatings: string[];
  animeOnly: boolean;
  categories: string[];
  countries: string[];
  decades: string[];
  developers: string[];
  franchises: string[];
  gameModes: string[];
  gameTypes: string[];
  genres: string[];
  languages: string[];
  page: number;
  platforms: string[];
  publishers: string[];
  query: string;
  runtimeBucket: BrowseRuntimeBucket | null;
  seriesStatuses: string[];
  sort: BrowseSortOption;
  statuses: string[];
  types: CatalogueMediaKind[];
  watchProviders: string[];
  year: number | null;
  yearFrom: number | null;
  yearTo: number | null;
}

export interface BrowseAppliedChip {
  groupLabel: string;
  key: string;
  label: string;
  value: string;
}

export interface BrowseTitleRecord {
  ageRating?: string | null | undefined;
  ageRatingSystem?: string | null | undefined;
  categories: readonly string[];
  countries: readonly string[];
  createdAtOrder: number;
  developers: readonly string[];
  franchises: readonly string[];
  gameModes: readonly BrowseGameMode[];
  gameType?: BrowseGameType | null | undefined;
  genres: readonly string[];
  isAnime: boolean;
  item: CatalogueTitleItem;
  languages: readonly string[];
  platforms: readonly string[];
  publishers: readonly string[];
  releaseStatus: string;
  runtimeMinutes?: number | null | undefined;
  seriesStatus?: string | null | undefined;
  watchProviders: readonly string[];
}

export interface BrowsePageResult {
  facets: BrowseFacetGroupOptions;
  isBackendAvailable: boolean;
  items: readonly CatalogueTitleItem[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface BrowseGenreDirectoryItem {
  id: string;
  name: string;
  slug: string;
  supportedKinds?: readonly CatalogueMediaKind[] | undefined;
  titleCount?: number | null | undefined;
}

export interface BrowseCategoryDirectoryItem {
  aliases?: readonly string[] | undefined;
  id: string;
  keywordType: BrowseKeywordType;
  name: string;
  slug: string;
  supportedKinds?: readonly CatalogueMediaKind[] | undefined;
  titleCount?: number | null | undefined;
}

export interface BrowseFranchiseDirectoryItem {
  artworkAlt?: string | null | undefined;
  artworkUrl?: string | null | undefined;
  href?: string | null | undefined;
  id: string;
  mediaKinds?: readonly CatalogueMediaKind[] | undefined;
  name: string;
  slug?: string | null | undefined;
  titleCount?: number | null | undefined;
}
