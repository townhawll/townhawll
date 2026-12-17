import {
  browsePublicCatalogue,
  findPublicFranchise,
  type FranchiseTitleFilters,
  type FranchiseViewer,
  listPublicCategories,
  listPublicFranchises,
  listPublicGenres,
  type PublicBrowseInput,
} from "@townhawll/content/public-discovery";
import { db } from "@townhawll/db";

import {
  DEFAULT_BROWSE_PAGE_SIZE,
  encodeCategoryFilterValue,
  parseCategoryFilterValue,
} from "@/components/browse/browse-helpers";
import type {
  BrowseCategoryDirectoryItem,
  BrowseFacetGroupOptions,
  BrowseFilterOption,
  BrowseFilterState,
  BrowseFranchiseDirectoryItem,
  BrowseGenreDirectoryItem,
  BrowsePageResult,
  BrowseSortOption,
} from "@/components/browse/browse-types";
import type { CatalogueMediaKind } from "@/components/catalogue";
import { toCatalogueTitleItem } from "@/lib/public-catalogue-adapters";

const AGE_RATING_OPTIONS: readonly BrowseFilterOption[] = [
  { label: "3+", value: "3+" },
  { label: "7+", value: "7+" },
  { label: "13+", value: "13+" },
  { label: "16+", value: "16+" },
  { label: "18+", value: "18+" },
];

const ALL_KINDS: readonly CatalogueMediaKind[] = ["GAME", "MOVIE", "SERIES"];

function addKindToMap(
  map: Map<string, Set<CatalogueMediaKind>>,
  id: string,
  kind: CatalogueMediaKind,
) {
  const existing = map.get(id);
  if (existing) {
    existing.add(kind);
  } else {
    map.set(id, new Set([kind]));
  }
}

export async function getPublicGenresDirectory(): Promise<
  BrowseGenreDirectoryItem[]
> {
  const [allGenres, ...kindLists] = await Promise.all([
    listPublicGenres(db, { pageSize: 200 }),
    ...ALL_KINDS.map((kind) => listPublicGenres(db, { kind, pageSize: 200 })),
  ]);

  const kindMap = new Map<string, Set<CatalogueMediaKind>>();
  ALL_KINDS.forEach((kind, index) => {
    for (const genre of kindLists[index] ?? []) {
      addKindToMap(kindMap, genre.id, kind);
    }
  });

  return allGenres.map((genre) => ({
    id: genre.id,
    name: genre.name,
    slug: genre.slug,
    supportedKinds: [...(kindMap.get(genre.id) ?? [])],
    titleCount: genre.titleCount,
  }));
}

export async function getPublicCategoriesDirectory(): Promise<
  BrowseCategoryDirectoryItem[]
> {
  const [allGroups, ...kindGroupLists] = await Promise.all([
    listPublicCategories(db, { pageSize: 200 }),
    ...ALL_KINDS.map((kind) =>
      listPublicCategories(db, { kind, pageSize: 200 }),
    ),
  ]);

  const kindMap = new Map<string, Set<CatalogueMediaKind>>();
  ALL_KINDS.forEach((kind, index) => {
    for (const group of kindGroupLists[index] ?? []) {
      for (const item of group.items) {
        addKindToMap(kindMap, item.id, kind);
      }
    }
  });

  return allGroups.flatMap((group) =>
    group.items.map((item) => ({
      id: item.id,
      keywordType: item.type,
      name: item.name,
      slug: item.slug,
      supportedKinds: [...(kindMap.get(item.id) ?? [])],
      titleCount: item.titleCount,
    })),
  );
}

export async function getPublicFranchisesDirectory(): Promise<
  BrowseFranchiseDirectoryItem[]
> {
  const franchises = await listPublicFranchises(db, { pageSize: 200 });

  return franchises.map((franchise) => ({
    artworkAlt: `${franchise.name} artwork`,
    artworkUrl: franchise.artworkUrl,
    href: `/franchises/${encodeURIComponent(franchise.id)}`,
    id: franchise.id,
    mediaKinds: franchise.kinds,
    name: franchise.name,
    titleCount: franchise.titleCount,
  }));
}

export async function getPublicFranchiseDetail(
  franchiseId: string,
  filters: FranchiseTitleFilters = {},
  viewer: FranchiseViewer = null,
) {
  const franchise = await findPublicFranchise(
    db,
    franchiseId,
    {
      ...filters,
      pageSize: DEFAULT_BROWSE_PAGE_SIZE,
    },
    viewer,
  );

  if (!franchise) return null;

  const totalCount = franchise.titles.total;
  const totalPages =
    totalCount === 0 ? 0 : Math.ceil(totalCount / franchise.titles.pageSize);

  return {
    artworkUrl: franchise.artworkUrl,
    description: franchise.description,
    id: franchise.id,
    items: franchise.titles.items.map(toCatalogueTitleItem),
    kinds: franchise.kinds,
    name: franchise.name,
    page: franchise.titles.page,
    pageSize: franchise.titles.pageSize,
    titleCount: franchise.titleCount,
    totalCount,
    totalPages,
    type: franchise.type,
  };
}

function mapBrowseSort(
  sort: BrowseSortOption,
): NonNullable<PublicBrowseInput["sort"]> {
  switch (sort) {
    case "added":
      return "added-desc";
    case "title-asc":
      return "title-asc";
    case "title-desc":
      return "title-desc";
    case "upcoming":
      return "release-asc";
    case "recent":
    default:
      return "release-desc";
  }
}

export async function browsePublicDirectory(
  filters: BrowseFilterState,
): Promise<BrowsePageResult> {
  const singleKind: CatalogueMediaKind | undefined =
    filters.types.length === 1 ? filters.types[0] : undefined;

  const requestedGenre = filters.genres[0]?.trim();
  const requestedCategory = filters.categories[0]?.trim();
  const requestedFranchise = filters.franchises[0]?.trim();
  const requestedLanguage = filters.languages[0]?.trim();
  const requestedCountry = filters.countries[0]?.trim().toUpperCase();
  const invalidLocale = Boolean(
    (requestedLanguage &&
      !/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(requestedLanguage)) ||
    (requestedCountry && !/^[A-Z]{2}$/.test(requestedCountry)),
  );
  const browseInput: PublicBrowseInput = {
    ageRating: filters.ageRatings[0]?.trim() || undefined,
    country: requestedCountry,
    isAnime: filters.animeOnly ? true : undefined,
    kind: singleKind,
    language: requestedLanguage,
    page: filters.page,
    pageSize: DEFAULT_BROWSE_PAGE_SIZE,
    platformSlug: filters.platforms[0]?.trim() || undefined,
    query: filters.query.trim().slice(0, 150) || undefined,
    sort: mapBrowseSort(filters.sort),
    year: filters.year ?? undefined,
  };
  const [genreRows, categoryGroups, franchiseRows, unfilteredByFacet] =
    await Promise.all([
      listPublicGenres(db, { kind: singleKind, pageSize: 200 }),
      listPublicCategories(db, { kind: singleKind, pageSize: 200 }),
      listPublicFranchises(db, { kind: singleKind, pageSize: 200 }),
      !invalidLocale &&
      !requestedGenre &&
      !requestedCategory &&
      !requestedFranchise
        ? browsePublicCatalogue(db, browseInput)
        : null,
    ]);

  const categoryRows = categoryGroups.flatMap((group) => group.items);

  const facets: BrowseFacetGroupOptions = {
    ageRatings: [...AGE_RATING_OPTIONS],
    categories: categoryRows.map((item) => ({
      count: item.titleCount,
      hint:
        item.type === "THEME"
          ? "Theme"
          : item.type === "TAG"
            ? "Tag"
            : "Keyword",
      label: item.name,
      value: encodeCategoryFilterValue(item.type, item.slug),
    })),
    countries: [],
    decades: [],
    developers: [],
    franchises: franchiseRows.map((franchise) => ({
      count: franchise.titleCount,
      label: franchise.name,
      value: franchise.id,
    })),
    gameModes: [],
    gameTypes: [],
    genres: genreRows.map((genre) => ({
      count: genre.titleCount,
      label: genre.name,
      value: genre.slug,
    })),
    languages: [],
    multiSelect: false,
    platforms: [],
    publishers: [],
    releaseStatuses: [],
    runtimeBuckets: [],
    seriesStatuses: [],
    supportedSorts: ["recent", "added", "title-asc", "title-desc"],
    supportsAnimeFilter: true,
    supportsSingleYear: true,
    supportsYearRange: false,
    watchProviders: [],
  };

  let impossibleFilter = invalidLocale;

  let genreId: string | undefined;
  if (requestedGenre) {
    const match = genreRows.find(
      (g) =>
        g.id === requestedGenre ||
        g.slug.toLowerCase() === requestedGenre.toLowerCase(),
    );
    if (!match) {
      impossibleFilter = true;
    } else {
      genreId = match.id;
    }
  }

  let categoryId: string | undefined;
  if (requestedCategory) {
    const parsedCat = parseCategoryFilterValue(requestedCategory);
    const match = categoryRows.find((c) => {
      if (c.id === requestedCategory) return true;
      if (parsedCat.keywordType && c.type !== parsedCat.keywordType) {
        return false;
      }
      return c.slug.toLowerCase() === parsedCat.slug.toLowerCase();
    });
    if (!match) {
      impossibleFilter = true;
    } else {
      categoryId = match.id;
    }
  }

  let franchiseId: string | undefined;
  if (requestedFranchise) {
    const match = franchiseRows.find(
      (f) =>
        f.id === requestedFranchise ||
        f.name.toLowerCase() === requestedFranchise.toLowerCase(),
    );
    if (!match) {
      impossibleFilter = true;
    } else {
      franchiseId = match.id;
    }
  }

  if (impossibleFilter) {
    return {
      facets,
      isBackendAvailable: true,
      items: [],
      page: filters.page,
      pageSize: DEFAULT_BROWSE_PAGE_SIZE,
      totalCount: 0,
      totalPages: 0,
    };
  }

  const result =
    unfilteredByFacet ??
    (await browsePublicCatalogue(db, {
      ...browseInput,
      categoryId,
      franchiseId,
      genreId,
    }));

  const totalPages =
    result.total === 0 ? 0 : Math.ceil(result.total / result.pageSize);

  return {
    facets,
    isBackendAvailable: true,
    items: result.items.map(toCatalogueTitleItem),
    page: result.page,
    pageSize: result.pageSize,
    totalCount: result.total,
    totalPages,
  };
}
