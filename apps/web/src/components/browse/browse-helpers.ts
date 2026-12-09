import type { CatalogueMediaKind } from "@/components/catalogue";
import type {
  BrowseAppliedChip,
  BrowseCategoryDirectoryItem,
  BrowseContentScope,
  BrowseFacetGroupOptions,
  BrowseFilterOption,
  BrowseFilterState,
  BrowseFranchiseDirectoryItem,
  BrowseKeywordType,
  BrowsePageResult,
  BrowseRuntimeBucket,
  BrowseSortOption,
  BrowseTitleRecord,
} from "./browse-types";

export const DEFAULT_BROWSE_PAGE_SIZE = 24;

export const BROWSE_SORT_LABELS: Record<BrowseSortOption, string> = {
  recent: "Recently released",
  upcoming: "Upcoming releases",
  added: "Recently added",
  "title-asc": "Title A–Z",
  "title-desc": "Title Z–A",
};

export const BROWSE_TYPE_OPTIONS: ReadonlyArray<{
  label: string;
  shortLabel: string;
  value: CatalogueMediaKind;
}> = [
  { label: "Games", shortLabel: "Game", value: "GAME" },
  { label: "Movies", shortLabel: "Movie", value: "MOVIE" },
  { label: "Shows", shortLabel: "Show", value: "SERIES" },
];

export const BROWSE_DECADE_OPTIONS: ReadonlyArray<BrowseFilterOption> = [
  { label: "2020s", value: "2020s" },
  { label: "2010s", value: "2010s" },
  { label: "2000s", value: "2000s" },
  { label: "1990s", value: "1990s" },
  { label: "Before 1990", value: "older" },
];

export const EMPTY_BROWSE_FACETS: BrowseFacetGroupOptions = {
  ageRatings: [],
  categories: [],
  countries: [],
  decades: [],
  developers: [],
  franchises: [],
  gameModes: [],
  gameTypes: [],
  genres: [],
  languages: [],
  multiSelect: true,
  platforms: [],
  publishers: [],
  releaseStatuses: [],
  runtimeBuckets: [],
  seriesStatuses: [],
  supportedSorts: ["recent", "added", "title-asc", "title-desc"],
  supportsAnimeFilter: false,
  supportsSingleYear: false,
  supportsYearRange: true,
  watchProviders: [],
};

export const EMPTY_BROWSE_RESULT: BrowsePageResult = {
  facets: EMPTY_BROWSE_FACETS,
  isBackendAvailable: false,
  items: [],
  page: 1,
  pageSize: DEFAULT_BROWSE_PAGE_SIZE,
  totalCount: 0,
  totalPages: 0,
};

export function createDefaultBrowseFilters(
  overrides: Partial<BrowseFilterState> = {},
): BrowseFilterState {
  return {
    ageRatings: [],
    animeOnly: false,
    categories: [],
    countries: [],
    decades: [],
    developers: [],
    franchises: [],
    gameModes: [],
    gameTypes: [],
    genres: [],
    languages: [],
    page: 1,
    platforms: [],
    publishers: [],
    query: "",
    runtimeBucket: null,
    seriesStatuses: [],
    sort: "recent",
    statuses: [],
    types: [],
    watchProviders: [],
    year: null,
    yearFrom: null,
    yearTo: null,
    ...overrides,
  };
}

export function getBrowseContentScope(
  types: readonly CatalogueMediaKind[],
): BrowseContentScope {
  if (types.length === 0) return "all";
  if (types.length === 1 && types[0] === "GAME") return "games";
  if (types.every((kind) => kind === "MOVIE" || kind === "SERIES")) {
    return "screen";
  }
  return "mixed";
}

export interface BrowseFilterApplicability {
  scope: BrowseContentScope;
  showAnimeFilter: boolean;
  showGameFilters: boolean;
  showMovieRuntimeFilter: boolean;
  showScreenFilters: boolean;
  showSeriesStatusFilter: boolean;
}

export function getBrowseFilterApplicability(
  types: readonly CatalogueMediaKind[],
): BrowseFilterApplicability {
  const scope = getBrowseContentScope(types);
  const showGameFilters = scope === "games";
  const showScreenFilters = scope === "screen";

  return {
    scope,
    showAnimeFilter: showScreenFilters,
    showGameFilters,
    showMovieRuntimeFilter: showScreenFilters && types.includes("MOVIE"),
    showScreenFilters,
    showSeriesStatusFilter: showScreenFilters && types.includes("SERIES"),
  };
}

export function sanitizeBrowseFiltersForScope(
  filters: BrowseFilterState,
): BrowseFilterState {
  const applicability = getBrowseFilterApplicability(filters.types);

  return {
    ...filters,
    animeOnly: applicability.showAnimeFilter ? filters.animeOnly : false,
    countries: applicability.showScreenFilters ? filters.countries : [],
    developers: applicability.showGameFilters ? filters.developers : [],
    gameModes: applicability.showGameFilters ? filters.gameModes : [],
    gameTypes: applicability.showGameFilters ? filters.gameTypes : [],
    languages: applicability.showScreenFilters ? filters.languages : [],
    platforms: applicability.showGameFilters ? filters.platforms : [],
    publishers: applicability.showGameFilters ? filters.publishers : [],
    runtimeBucket: applicability.showMovieRuntimeFilter
      ? filters.runtimeBucket
      : null,
    seriesStatuses: applicability.showSeriesStatusFilter
      ? filters.seriesStatuses
      : [],
    watchProviders: applicability.showScreenFilters
      ? filters.watchProviders
      : [],
  };
}

export function encodeCategoryFilterValue(
  keywordType: BrowseKeywordType,
  slug: string,
): string {
  return `${keywordType}:${slug}`;
}

export function parseCategoryFilterValue(value: string): {
  keywordType: BrowseKeywordType | null;
  slug: string;
} {
  const idx = value.indexOf(":");
  if (idx <= 0) {
    return { keywordType: null, slug: value.trim() };
  }
  const rawType = value.slice(0, idx).toUpperCase();
  const slug = value.slice(idx + 1).trim();
  if (rawType === "THEME" || rawType === "TAG" || rawType === "KEYWORD") {
    return { keywordType: rawType, slug };
  }
  return { keywordType: null, slug: value.trim() };
}

export function getKeywordTypeLabel(keywordType: BrowseKeywordType): string {
  switch (keywordType) {
    case "THEME":
      return "Theme";
    case "TAG":
      return "Tag";
    case "KEYWORD":
      return "Keyword";
  }
}

export function getFranchiseDestinationHref(
  franchise: Pick<BrowseFranchiseDirectoryItem, "href" | "id" | "slug">,
): string {
  const explicitHref = franchise.href?.trim();
  if (explicitHref) return explicitHref;
  const key = franchise.slug?.trim() || franchise.id;
  return buildBrowseHref({ franchises: [key] });
}

function splitParamList(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  const entries = Array.isArray(raw) ? raw : [raw];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of entries) {
    for (const part of entry.split(",")) {
      const trimmed = part.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        result.push(trimmed);
      }
    }
  }

  return result;
}

function parseTypesParam(
  raw: string | string[] | undefined,
): CatalogueMediaKind[] {
  const tokens = splitParamList(raw).map((token) => token.toLowerCase());
  const selected = new Set<CatalogueMediaKind>();

  for (const token of tokens) {
    if (token === "game" || token === "games") {
      selected.add("GAME");
    } else if (token === "movie" || token === "movies") {
      selected.add("MOVIE");
    } else if (token === "series" || token === "show" || token === "shows") {
      selected.add("SERIES");
    } else if (token === "screen") {
      selected.add("MOVIE");
      selected.add("SERIES");
    }
  }

  return BROWSE_TYPE_OPTIONS.map((o) => o.value).filter((kind) =>
    selected.has(kind),
  );
}

function parseSortParam(raw: string | string[] | undefined): BrowseSortOption {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const normalized = value?.trim().toLowerCase();
  if (
    normalized === "recent" ||
    normalized === "upcoming" ||
    normalized === "added" ||
    normalized === "title-asc" ||
    normalized === "title-desc"
  ) {
    return normalized;
  }
  return "recent";
}

function parsePositiveIntParam(
  raw: string | string[] | undefined,
): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseRuntimeParam(
  raw: string | string[] | undefined,
): BrowseRuntimeBucket | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === "under-90" || value === "90-to-140" || value === "over-140") {
    return value;
  }
  return null;
}

export type BrowseRawSearchParams = Record<
  string,
  string | string[] | undefined
>;

export function parseBrowseSearchParams(
  params: BrowseRawSearchParams,
): BrowseFilterState {
  const rawQuery = Array.isArray(params.q) ? params.q[0] : params.q;
  const rawAnime = Array.isArray(params.anime) ? params.anime[0] : params.anime;
  const page = parsePositiveIntParam(params.page) ?? 1;

  const parsed = createDefaultBrowseFilters({
    ageRatings: splitParamList(params.rating),
    animeOnly: rawAnime === "1" || rawAnime === "true",
    categories: splitParamList(params.category),
    countries: splitParamList(params.country),
    decades: splitParamList(params.decade),
    developers: splitParamList(params.developer),
    franchises: splitParamList(params.franchise),
    gameModes: splitParamList(params.mode),
    gameTypes: splitParamList(params.gameType),
    genres: splitParamList(params.genre),
    languages: splitParamList(params.language),
    page,
    platforms: splitParamList(params.platform),
    publishers: splitParamList(params.publisher),
    query: typeof rawQuery === "string" ? rawQuery : "",
    runtimeBucket: parseRuntimeParam(params.runtime),
    seriesStatuses: splitParamList(params.seriesStatus),
    sort: parseSortParam(params.sort),
    statuses: splitParamList(params.status),
    types: parseTypesParam(params.type),
    watchProviders: splitParamList(params.provider),
    year: parsePositiveIntParam(params.year),
    yearFrom: parsePositiveIntParam(params.yearFrom),
    yearTo: parsePositiveIntParam(params.yearTo),
  });

  return sanitizeBrowseFiltersForScope(parsed);
}

function serializeTypesParam(
  types: readonly CatalogueMediaKind[],
): string | null {
  if (types.length === 0 || types.length === 3) return null;
  if (
    types.length === 2 &&
    types.includes("MOVIE") &&
    types.includes("SERIES")
  ) {
    return "screen";
  }
  return types
    .map((kind) =>
      kind === "GAME" ? "game" : kind === "MOVIE" ? "movie" : "show",
    )
    .join(",");
}

function areSameTypeLists(
  a: readonly CatalogueMediaKind[],
  b: readonly CatalogueMediaKind[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((kind) => b.includes(kind));
}

export function buildBrowseHref(
  partialState: Partial<BrowseFilterState>,
  basePath = "/browse",
  defaultTypes: readonly CatalogueMediaKind[] = [],
): string {
  const state = sanitizeBrowseFiltersForScope(
    createDefaultBrowseFilters(partialState),
  );
  const params = new URLSearchParams();

  if (state.query.trim()) params.set("q", state.query.trim());
  if (state.sort !== "recent") params.set("sort", state.sort);

  if (!areSameTypeLists(state.types, defaultTypes)) {
    const typeParam = serializeTypesParam(state.types);
    if (typeParam) {
      params.set("type", typeParam);
    } else if (defaultTypes.length > 0) {
      params.set("type", "all");
    }
  }

  const listParams: ReadonlyArray<[string, readonly string[]]> = [
    ["genre", state.genres],
    ["category", state.categories],
    ["franchise", state.franchises],
    ["decade", state.decades],
    ["status", state.statuses],
    ["rating", state.ageRatings],
    ["platform", state.platforms],
    ["mode", state.gameModes],
    ["gameType", state.gameTypes],
    ["developer", state.developers],
    ["publisher", state.publishers],
    ["language", state.languages],
    ["country", state.countries],
    ["provider", state.watchProviders],
    ["seriesStatus", state.seriesStatuses],
  ];

  for (const [key, values] of listParams) {
    if (values.length > 0) {
      params.set(key, values.join(","));
    }
  }

  if (state.year) params.set("year", String(state.year));
  if (state.yearFrom) params.set("yearFrom", String(state.yearFrom));
  if (state.yearTo) params.set("yearTo", String(state.yearTo));
  if (state.animeOnly) params.set("anime", "1");
  if (state.runtimeBucket) params.set("runtime", state.runtimeBucket);
  if (state.page > 1) params.set("page", String(state.page));

  const queryString = params.toString();
  return queryString ? `${basePath}?${queryString}` : basePath;
}

export function countActiveBrowseFilters(filters: BrowseFilterState): number {
  const sanitized = sanitizeBrowseFiltersForScope(filters);
  let count = 0;

  if (sanitized.query.trim()) count += 1;
  count += sanitized.types.length;
  count += sanitized.genres.length;
  count += sanitized.categories.length;
  count += sanitized.franchises.length;
  count += sanitized.decades.length;
  if (sanitized.year !== null) count += 1;
  if (sanitized.yearFrom !== null || sanitized.yearTo !== null) count += 1;
  count += sanitized.statuses.length;
  count += sanitized.ageRatings.length;
  count += sanitized.platforms.length;
  count += sanitized.gameModes.length;
  count += sanitized.gameTypes.length;
  count += sanitized.developers.length;
  count += sanitized.publishers.length;
  if (sanitized.animeOnly) count += 1;
  count += sanitized.languages.length;
  count += sanitized.countries.length;
  count += sanitized.watchProviders.length;
  if (sanitized.runtimeBucket) count += 1;
  count += sanitized.seriesStatuses.length;

  return count;
}

function findOptionLabel(
  options: readonly BrowseFilterOption[],
  value: string,
): string {
  return options.find((opt) => opt.value === value)?.label ?? value;
}

export function getAppliedBrowseChips(
  filters: BrowseFilterState,
  facets: BrowseFacetGroupOptions,
): BrowseAppliedChip[] {
  const s = sanitizeBrowseFiltersForScope(filters);
  const chips: BrowseAppliedChip[] = [];

  if (s.query.trim()) {
    chips.push({
      groupLabel: "Search",
      key: "query",
      label: `“${s.query.trim()}”`,
      value: s.query.trim(),
    });
  }

  for (const kind of s.types) {
    const label =
      BROWSE_TYPE_OPTIONS.find((item) => item.value === kind)?.label ?? kind;
    chips.push({ groupLabel: "Type", key: "type", label, value: kind });
  }

  const mappedGroups: ReadonlyArray<{
    groupLabel: string;
    key: string;
    options: readonly BrowseFilterOption[];
    values: readonly string[];
  }> = [
    {
      groupLabel: "Genre",
      key: "genre",
      options: facets.genres,
      values: s.genres,
    },
    {
      groupLabel: "Category",
      key: "category",
      options: facets.categories,
      values: s.categories,
    },
    {
      groupLabel: "Franchise",
      key: "franchise",
      options: facets.franchises,
      values: s.franchises,
    },
    {
      groupLabel: "Era",
      key: "decade",
      options: facets.decades,
      values: s.decades,
    },
    {
      groupLabel: "Status",
      key: "status",
      options: facets.releaseStatuses,
      values: s.statuses,
    },
    {
      groupLabel: "Age Rating",
      key: "rating",
      options: facets.ageRatings,
      values: s.ageRatings,
    },
    {
      groupLabel: "Platform",
      key: "platform",
      options: facets.platforms,
      values: s.platforms,
    },
    {
      groupLabel: "Mode",
      key: "mode",
      options: facets.gameModes,
      values: s.gameModes,
    },
    {
      groupLabel: "Release",
      key: "gameType",
      options: facets.gameTypes,
      values: s.gameTypes,
    },
    {
      groupLabel: "Developer",
      key: "developer",
      options: facets.developers,
      values: s.developers,
    },
    {
      groupLabel: "Publisher",
      key: "publisher",
      options: facets.publishers,
      values: s.publishers,
    },
    {
      groupLabel: "Language",
      key: "language",
      options: facets.languages,
      values: s.languages,
    },
    {
      groupLabel: "Country",
      key: "country",
      options: facets.countries,
      values: s.countries,
    },
    {
      groupLabel: "Streaming",
      key: "provider",
      options: facets.watchProviders,
      values: s.watchProviders,
    },
    {
      groupLabel: "Series Status",
      key: "seriesStatus",
      options: facets.seriesStatuses,
      values: s.seriesStatuses,
    },
  ];

  for (const group of mappedGroups) {
    for (const val of group.values) {
      chips.push({
        groupLabel: group.groupLabel,
        key: group.key,
        label: findOptionLabel(group.options, val),
        value: val,
      });
    }
  }

  if (s.year !== null) {
    chips.push({
      groupLabel: "Year",
      key: "year",
      label: String(s.year),
      value: String(s.year),
    });
  }

  if (s.yearFrom !== null || s.yearTo !== null) {
    const label =
      s.yearFrom && s.yearTo
        ? `${s.yearFrom}–${s.yearTo}`
        : s.yearFrom
          ? `From ${s.yearFrom}`
          : `Up to ${s.yearTo}`;
    chips.push({
      groupLabel: "Year",
      key: "yearRange",
      label,
      value: "range",
    });
  }

  if (s.animeOnly) {
    chips.push({
      groupLabel: "Classification",
      key: "anime",
      label: "Anime only",
      value: "1",
    });
  }

  if (s.runtimeBucket) {
    chips.push({
      groupLabel: "Runtime",
      key: "runtime",
      label: findOptionLabel(facets.runtimeBuckets, s.runtimeBucket),
      value: s.runtimeBucket,
    });
  }

  return chips;
}

export function removeAppliedBrowseChip(
  filters: BrowseFilterState,
  chip: BrowseAppliedChip,
): BrowseFilterState {
  const next = { ...filters, page: 1 };
  const without = (list: readonly string[]) =>
    list.filter((item) => item !== chip.value);

  switch (chip.key) {
    case "query":
      next.query = "";
      return next;
    case "type":
      next.types = filters.types.filter((t) => t !== chip.value);
      return sanitizeBrowseFiltersForScope(next);
    case "genre":
      next.genres = without(filters.genres);
      return next;
    case "category":
      next.categories = without(filters.categories);
      return next;
    case "franchise":
      next.franchises = without(filters.franchises);
      return next;
    case "decade":
      next.decades = without(filters.decades);
      return next;
    case "year":
      next.year = null;
      return next;
    case "yearRange":
      next.yearFrom = null;
      next.yearTo = null;
      return next;
    case "status":
      next.statuses = without(filters.statuses);
      return next;
    case "rating":
      next.ageRatings = without(filters.ageRatings);
      return next;
    case "platform":
      next.platforms = without(filters.platforms);
      return next;
    case "mode":
      next.gameModes = without(filters.gameModes);
      return next;
    case "gameType":
      next.gameTypes = without(filters.gameTypes);
      return next;
    case "developer":
      next.developers = without(filters.developers);
      return next;
    case "publisher":
      next.publishers = without(filters.publishers);
      return next;
    case "language":
      next.languages = without(filters.languages);
      return next;
    case "country":
      next.countries = without(filters.countries);
      return next;
    case "provider":
      next.watchProviders = without(filters.watchProviders);
      return next;
    case "seriesStatus":
      next.seriesStatuses = without(filters.seriesStatuses);
      return next;
    case "anime":
      next.animeOnly = false;
      return next;
    case "runtime":
      next.runtimeBucket = null;
      return next;
    default:
      return next;
  }
}

function matchesDecade(
  year: number | null | undefined,
  decades: readonly string[],
): boolean {
  if (decades.length === 0) return true;
  if (typeof year !== "number") return false;

  return decades.some((decade) => {
    if (decade === "2020s") return year >= 2020 && year <= 2029;
    if (decade === "2010s") return year >= 2010 && year <= 2019;
    if (decade === "2000s") return year >= 2000 && year <= 2009;
    if (decade === "1990s") return year >= 1990 && year <= 1999;
    if (decade === "older") return year < 1990;
    return false;
  });
}

function matchesAny(
  recordValues: readonly string[],
  selectedValues: readonly string[],
): boolean {
  if (selectedValues.length === 0) return true;
  return selectedValues.some((val) => recordValues.includes(val));
}

function matchesRuntime(
  runtimeMinutes: number | null | undefined,
  bucket: BrowseRuntimeBucket | null,
): boolean {
  if (!bucket) return true;
  if (typeof runtimeMinutes !== "number") return false;
  if (bucket === "under-90") return runtimeMinutes < 90;
  if (bucket === "90-to-140")
    return runtimeMinutes >= 90 && runtimeMinutes <= 140;
  return runtimeMinutes > 140;
}

export function filterAndSortBrowseRecords(
  records: readonly BrowseTitleRecord[],
  rawFilters: BrowseFilterState,
  pageSize = DEFAULT_BROWSE_PAGE_SIZE,
): {
  items: BrowseTitleRecord[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
} {
  const filters = sanitizeBrowseFiltersForScope(rawFilters);
  const query = filters.query.trim().toLowerCase();

  let filtered = records.filter((record) => {
    if (filters.types.length > 0 && !filters.types.includes(record.item.kind)) {
      return false;
    }

    if (query) {
      const matchesTitle = record.item.title.toLowerCase().includes(query);
      if (!matchesTitle) return false;
    }

    if (!matchesAny(record.genres, filters.genres)) return false;
    if (!matchesAny(record.categories, filters.categories)) return false;
    if (!matchesAny(record.franchises, filters.franchises)) return false;
    if (!matchesDecade(record.item.releaseYear, filters.decades)) return false;

    if (
      filters.yearFrom !== null &&
      (typeof record.item.releaseYear !== "number" ||
        record.item.releaseYear < filters.yearFrom)
    ) {
      return false;
    }

    if (
      filters.yearTo !== null &&
      (typeof record.item.releaseYear !== "number" ||
        record.item.releaseYear > filters.yearTo)
    ) {
      return false;
    }

    if (
      filters.statuses.length > 0 &&
      !filters.statuses.includes(record.releaseStatus)
    ) {
      return false;
    }

    if (filters.ageRatings.length > 0) {
      const qualified =
        record.ageRatingSystem && record.ageRating
          ? `${record.ageRatingSystem}:${record.ageRating}`
          : (record.ageRating ?? "");
      if (
        !filters.ageRatings.includes(qualified) &&
        !(record.ageRating && filters.ageRatings.includes(record.ageRating))
      ) {
        return false;
      }
    }

    if (!matchesAny(record.platforms, filters.platforms)) return false;
    if (!matchesAny(record.gameModes, filters.gameModes)) return false;
    if (
      filters.gameTypes.length > 0 &&
      (!record.gameType || !filters.gameTypes.includes(record.gameType))
    ) {
      return false;
    }
    if (!matchesAny(record.developers, filters.developers)) return false;
    if (!matchesAny(record.publishers, filters.publishers)) return false;

    if (filters.animeOnly && !record.isAnime) return false;
    if (!matchesAny(record.languages, filters.languages)) return false;
    if (!matchesAny(record.countries, filters.countries)) return false;
    if (!matchesAny(record.watchProviders, filters.watchProviders))
      return false;
    if (!matchesRuntime(record.runtimeMinutes, filters.runtimeBucket)) {
      return false;
    }
    if (
      filters.seriesStatuses.length > 0 &&
      (!record.seriesStatus ||
        !filters.seriesStatuses.includes(record.seriesStatus))
    ) {
      return false;
    }

    return true;
  });

  if (filters.sort === "upcoming") {
    filtered = filtered.filter(
      (record) =>
        record.releaseStatus === "UPCOMING" ||
        record.releaseStatus === "IN_PRODUCTION" ||
        record.releaseStatus === "PLANNED" ||
        record.releaseStatus === "EARLY_ACCESS",
    );
  }

  const sorted = [...filtered].sort((a, b) => {
    switch (filters.sort) {
      case "title-asc":
        return a.item.title.localeCompare(b.item.title);
      case "title-desc":
        return b.item.title.localeCompare(a.item.title);
      case "added":
        return b.createdAtOrder - a.createdAtOrder;
      case "upcoming": {
        const ya = a.item.releaseYear ?? 9999;
        const yb = b.item.releaseYear ?? 9999;
        return ya !== yb ? ya - yb : a.item.title.localeCompare(b.item.title);
      }
      case "recent":
      default: {
        const ya = a.item.releaseYear ?? 0;
        const yb = b.item.releaseYear ?? 0;
        return yb !== ya ? yb - ya : a.item.title.localeCompare(b.item.title);
      }
    }
  });

  const totalCount = sorted.length;
  const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / pageSize);
  const safePage =
    totalPages === 0 ? 1 : Math.min(Math.max(1, filters.page), totalPages);
  const start = (safePage - 1) * pageSize;

  return {
    items: sorted.slice(start, start + pageSize),
    page: safePage,
    pageSize,
    totalCount,
    totalPages,
  };
}

export interface CategoryAlphabetGroup {
  items: BrowseCategoryDirectoryItem[];
  letter: string;
}

export function groupCategoriesAlphabetically(
  items: readonly BrowseCategoryDirectoryItem[],
): CategoryAlphabetGroup[] {
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name));
  const groupsMap = new Map<string, BrowseCategoryDirectoryItem[]>();

  for (const item of sorted) {
    const first = item.name.trim().charAt(0).toUpperCase();
    const letter = /^[A-Z]$/.test(first) ? first : "#";
    const list = groupsMap.get(letter);
    if (list) {
      list.push(item);
    } else {
      groupsMap.set(letter, [item]);
    }
  }

  return [...groupsMap.entries()]
    .sort(([a], [b]) => {
      if (a === "#") return -1;
      if (b === "#") return 1;
      return a.localeCompare(b);
    })
    .map(([letter, groupItems]) => ({
      items: groupItems,
      letter,
    }));
}
