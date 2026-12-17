import type {
  PublicCatalogueCard,
  PublicCataloguePoster,
  PublicTitleDetail,
} from "@townhawll/content/public-catalogue";

import type { CatalogueTitleItem } from "@/components/catalogue";
import { inferIsTitleReleased } from "@/components/library/library-helpers";
import { encodeCategoryFilterValue } from "@/components/browse/browse-helpers";
import type {
  TitleDetailCompany,
  TitleDetailData,
  TitleDetailPerson,
} from "@/components/title-detail";

const SHORT_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});

const MONTH_YEAR_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});

const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], {
  fallback: "none",
  type: "language",
});

const REGION_NAMES = new Intl.DisplayNames(["en"], {
  fallback: "none",
  type: "region",
});

const STATUS_LABELS: Readonly<Record<string, string>> = {
  CANCELED: "Canceled",
  CANCELLED: "Canceled",
  DELAYED: "Delayed",
  EARLY_ACCESS: "Early Access",
  ENDED: "Ended",
  IN_PRODUCTION: "In Production",
  PLANNED: "Planned",
  POST_PRODUCTION: "Post-Production",
  RELEASED: "Released",
  RETURNING: "Returning",
  UPCOMING: "Upcoming",
};

const GAME_MODE_LABELS: Readonly<Record<string, string>> = {
  CO_OP: "Co-op",
  MMO: "MMO",
  MULTIPLAYER: "Multiplayer",
  SINGLE_PLAYER: "Single-player",
  SPLIT_SCREEN: "Split-screen",
};

const VERSION_KIND_LABELS: Readonly<
  Record<"TECHNICAL" | "REMASTER" | "ENHANCED", string>
> = {
  ENHANCED: "Enhanced",
  REMASTER: "Remaster",
  TECHNICAL: "Technical version",
};

const ADD_ON_KIND_LABELS: Readonly<
  Record<"DLC" | "SMALL_EXPANSION" | "BONUS_CONTENT", string>
> = {
  BONUS_CONTENT: "Bonus content",
  DLC: "DLC",
  SMALL_EXPANSION: "Small expansion",
};

export function formatPublicReleaseDateLabel(
  releaseDate: PublicCatalogueCard["releaseDate"],
): string | null {
  if (!releaseDate) return null;

  if (releaseDate.precision === "DAY") {
    const parsed = new Date(`${releaseDate.date}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) return releaseDate.date;
    return SHORT_DATE_FORMAT.format(parsed);
  }

  if (releaseDate.precision === "MONTH") {
    const parsed = new Date(
      Date.UTC(releaseDate.year, releaseDate.month - 1, 1),
    );
    if (Number.isNaN(parsed.getTime())) {
      return `${releaseDate.year}-${String(releaseDate.month).padStart(2, "0")}`;
    }
    return MONTH_YEAR_FORMAT.format(parsed);
  }

  return String(releaseDate.year);
}

export function formatLanguageCode(code?: string | null): string | null {
  const trimmed = code?.trim();
  if (!trimmed) return null;
  try {
    return LANGUAGE_NAMES.of(trimmed) ?? trimmed.toUpperCase();
  } catch {
    return trimmed.toUpperCase();
  }
}

export function formatCountryCodes(
  codes?: readonly string[] | null,
): string | null {
  if (!codes || codes.length === 0) return null;
  const formatted = codes
    .map((code) => {
      const normalized = code.trim().toUpperCase();
      if (!normalized) return null;
      try {
        return REGION_NAMES.of(normalized) ?? normalized;
      } catch {
        return normalized;
      }
    })
    .filter((name): name is string => Boolean(name));

  if (formatted.length === 0) return null;
  return [...new Set(formatted)].join(", ");
}

export function formatStatusLabel(status?: string | null): string | null {
  if (!status || status === "UNKNOWN") return null;
  return STATUS_LABELS[status] ?? status;
}

export function toCatalogueTitleItem(
  card: PublicCataloguePoster & { interestedCount?: number | undefined },
): CatalogueTitleItem {
  return {
    artworkUrl: card.artworkUrl,
    id: card.id,
    ...(typeof card.interestedCount === "number"
      ? { interestedCount: card.interestedCount }
      : {}),
    kind: card.kind,
    releaseDateLabel: formatPublicReleaseDateLabel(card.releaseDate),
    releaseYear: card.releaseYear,
    slug: card.slug,
    title: card.title,
  };
}

function dedupeRelatedTitles(
  relationships: PublicTitleDetail["relationships"],
): CatalogueTitleItem[] {
  const seen = new Set<string>();
  const items: CatalogueTitleItem[] = [];

  for (const relation of relationships) {
    if (seen.has(relation.title.id)) continue;
    seen.add(relation.title.id);
    items.push(toCatalogueTitleItem(relation.title));
  }

  return items;
}

function mapCompanies(
  companies: PublicTitleDetail["companies"],
  roles: readonly string[],
): TitleDetailCompany[] {
  const seen = new Set<string>();
  const list: TitleDetailCompany[] = [];

  for (const company of companies) {
    if (!roles.includes(company.role) || seen.has(company.id)) continue;
    seen.add(company.id);
    list.push({
      id: company.id,
      name: company.name,
      roleLabel: company.role,
    });
  }

  return list;
}

function appendPersonCredit(
  list: TitleDetailPerson[],
  byPersonId: Map<string, { index: number; roles: string[] }>,
  credit: PublicTitleDetail["credits"][number],
  role: string | null,
) {
  const trimmedRole = role?.trim() || null;
  const existing = byPersonId.get(credit.person.id);

  if (existing) {
    if (
      trimmedRole &&
      !existing.roles.some(
        (item) => item.toLowerCase() === trimmedRole.toLowerCase(),
      )
    ) {
      existing.roles.push(trimmedRole);
      const target = list[existing.index];
      if (target) {
        target.role = existing.roles.join(" / ");
      }
    }
    return;
  }

  const roles = trimmedRole ? [trimmedRole] : [];
  byPersonId.set(credit.person.id, { index: list.length, roles });
  list.push({
    id: credit.id,
    personId: credit.person.id,
    imageUrl: credit.person.imageUrl,
    name: credit.person.name,
    role: roles.length > 0 ? roles.join(" / ") : null,
  });
}

export function toTitleDetailData(detail: PublicTitleDetail): TitleDetailData {
  const cast: TitleDetailPerson[] = [];
  const crew: TitleDetailPerson[] = [];
  const castByPerson = new Map<string, { index: number; roles: string[] }>();
  const crewByPerson = new Map<string, { index: number; roles: string[] }>();
  let director: string | null = null;

  for (const credit of detail.credits) {
    if (credit.type === "CAST") {
      appendPersonCredit(cast, castByPerson, credit, credit.characterName);
    } else {
      const role = credit.job ?? credit.department ?? null;
      if (!director && credit.job?.trim().toLowerCase() === "director") {
        director = credit.person.name;
      }
      appendPersonCredit(crew, crewByPerson, credit, role);
    }
  }

  const languageCode =
    detail.movie?.originalLanguageCode ??
    detail.series?.originalLanguageCode ??
    detail.game?.primaryLanguageCode ??
    null;

  const countryCodes =
    detail.movie?.productionCountryCodes ??
    detail.series?.originCountryCodes ??
    null;

  const rawStatus =
    detail.movie?.status ??
    detail.series?.status ??
    detail.game?.releaseStatus ??
    null;

  return {
    ageRating: detail.certification?.label ?? detail.ageRating ?? null,
    backdropUrl: detail.backdropUrl,
    cast,
    country: formatCountryCodes(countryCodes),
    crew,
    developers: mapCompanies(detail.companies, ["DEVELOPER"]),
    director,
    franchise: detail.franchises.map((item) => item.name).join(", ") || null,
    gameAddOns:
      detail.game?.addOns.map((addOn) => ({
        description: addOn.description,
        id: addOn.id,
        kindLabel: ADD_ON_KIND_LABELS[addOn.kind],
        name: addOn.name,
        releaseDateLabel: formatPublicReleaseDateLabel(addOn.releaseDate),
      })) ?? [],
    gameEditions:
      detail.game?.editions.map((edition) => ({
        description: edition.description,
        id: edition.id,
        includedAddOns: edition.includedAddOns.map((addOn) => ({
          id: addOn.id,
          kindLabel: ADD_ON_KIND_LABELS[addOn.kind],
          name: addOn.name,
        })),
        includedExpansions:
          edition.includedExpansions.map(toCatalogueTitleItem),
        includesBaseGame: edition.includesBaseGame,
        name: edition.name,
        platforms: edition.platforms.map((platform) => platform.name),
        releaseDateLabel: formatPublicReleaseDateLabel(edition.releaseDate),
        version: edition.version
          ? {
              id: edition.version.id,
              kindLabel: VERSION_KIND_LABELS[edition.version.kind],
              name: edition.version.name,
            }
          : null,
      })) ?? [],
    gameModes:
      detail.game?.modes.map((mode) => GAME_MODE_LABELS[mode] ?? mode) ?? [],
    gameRequirements: detail.game?.requirements ?? [],
    gameVersions:
      detail.game?.versions.map((version) => ({
        description: version.description,
        id: version.id,
        kind: version.kind,
        kindLabel: VERSION_KIND_LABELS[version.kind],
        name: version.name,
        platformReleases: version.platformReleases.map((release) => ({
          platform: release.platform,
          releaseDateLabel: formatPublicReleaseDateLabel(release.releaseDate),
          releaseStatusLabel: formatStatusLabel(release.releaseStatus),
        })),
        requirements: version.requirements,
        releaseDateLabel: formatPublicReleaseDateLabel(version.releaseDate),
      })) ?? [],
    genres: detail.genres.map((genre) => genre.name),
    hasTrailer: detail.hasTrailer,
    id: detail.id,
    engagementOpen: detail.engagementOpen,
    isReleased: inferIsTitleReleased(detail.releaseDate),
    kind: detail.kind,
    language: formatLanguageCode(languageCode),
    originalTitle: detail.originalTitle,
    overview: detail.overview,
    platforms: [
      ...new Set([
        ...detail.platforms.map((platform) => platform.name),
        ...(detail.game?.versions.flatMap((version) =>
          version.platformReleases.map((release) => release.platform.name),
        ) ?? []),
      ]),
    ],
    posterUrl: detail.artworkUrl ?? detail.posterUrl,
    masterPosterUrl: detail.posterUrl,
    productionCompanies: mapCompanies(detail.companies, [
      "PRODUCTION_COMPANY",
      "STUDIO",
      "NETWORK",
    ]),
    publishers: mapCompanies(detail.companies, ["PUBLISHER"]),
    relatedTitles: dedupeRelatedTitles(detail.relationships),
    releaseDateLabel: formatPublicReleaseDateLabel(detail.releaseDate),
    releaseYear: detail.releaseYear,
    runtimeMinutes:
      detail.movie?.runtimeMinutes ??
      detail.series?.averageEpisodeRuntime ??
      null,
    seasons: detail.series?.seasons.map((season) => ({
      airDate: season.airDate,
      episodeCount: season.episodeCount,
      id: season.id,
      name: season.name,
      posterUrl: season.posterUrl,
      masterPosterUrl: season.masterPosterUrl,
      seasonNumber: season.seasonNumber,
    })),
    seasonsCount: detail.series?.numberOfSeasons ?? null,
    slug: detail.slug,
    statusLabel: formatStatusLabel(rawStatus),
    taxonomyLinks: [
      ...detail.genres.map(({ name, slug }) => ({
        name,
        href: `/browse?${new URLSearchParams({ type: "all", genre: slug })}`,
      })),
      ...detail.keywords.map(({ name, slug, type }) => ({
        name,
        href: `/browse?${new URLSearchParams({ type: "all", category: encodeCategoryFilterValue(type, slug) })}`,
      })),
    ],
    themes: detail.keywords
      .filter((keyword) => keyword.type === "THEME")
      .map((keyword) => keyword.name),
    title: detail.title,
    videos: detail.videos,
  };
}
