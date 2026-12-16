import type {
  CatalogueMediaKind,
  CatalogueTitleItem,
} from "@/components/catalogue";

export interface TitleDetailPerson {
  id: string;
  personId: string;
  imageUrl?: string | null | undefined;
  name: string;
  role?: string | null | undefined;
}

export interface TitleDetailCompany {
  id: string;
  name: string;
  roleLabel?: string | null | undefined;
}

export interface TitleDetailFact {
  label: string;
  value: string;
}

export interface TitleDetailSeason {
  airDate?: string | null | undefined;
  episodeCount?: number | null | undefined;
  id: string;
  name?: string | null | undefined;
  posterUrl?: string | null | undefined;
  seasonNumber: number;
  masterPosterUrl?: string | null;
}

export interface TitleDetailVideo {
  embedUrl: string;
  id: string;
  isPrimary: boolean;
  languageCode?: string | null | undefined;
  name?: string | null | undefined;
  type: "TRAILER" | "TEASER" | "GAMEPLAY" | "OTHER";
}

export interface TitleDetailGamePlatformRelease {
  platform: { name: string; slug: string };
  releaseDateLabel?: string | null | undefined;
  releaseStatusLabel?: string | null | undefined;
}

export interface TitleDetailSystemRequirement {
  platform: "WINDOWS" | "MACOS" | "LINUX";
  tier: "MINIMUM" | "RECOMMENDED";
  os?: string | null | undefined;
  cpu?: string | null | undefined;
  gpu?: string | null | undefined;
  ramMb?: number | null | undefined;
  storageMb?: number | null | undefined;
  directX?: string | null | undefined;
  additionalNotes?: string | null | undefined;
}

export interface TitleDetailGameVersion {
  id: string;
  name: string;
  kind: "TECHNICAL" | "REMASTER" | "ENHANCED";
  kindLabel: string;
  description?: string | null | undefined;
  releaseDateLabel?: string | null | undefined;
  platformReleases: readonly TitleDetailGamePlatformRelease[];
  requirements: readonly TitleDetailSystemRequirement[];
}

export interface TitleDetailGameEdition {
  id: string;
  name: string;
  description?: string | null | undefined;
  releaseDateLabel?: string | null | undefined;
  platforms: readonly string[];
  includesBaseGame: true;
  version?: { id: string; name: string; kindLabel: string } | null | undefined;
  includedExpansions: readonly CatalogueTitleItem[];
  includedAddOns: readonly {
    id: string;
    name: string;
    kindLabel: string;
  }[];
}

export interface TitleDetailGameAddOn {
  id: string;
  name: string;
  kindLabel: string;
  description?: string | null | undefined;
  releaseDateLabel?: string | null | undefined;
}

export interface TitleDetailData {
  ageRating?: string | null | undefined;
  backdropUrl?: string | null | undefined;
  cast?: readonly TitleDetailPerson[] | undefined;
  country?: string | null | undefined;
  crew?: readonly TitleDetailPerson[] | undefined;
  developers?: readonly TitleDetailCompany[] | undefined;
  director?: string | null | undefined;
  franchise?: string | null | undefined;
  gameAddOns?: readonly TitleDetailGameAddOn[] | undefined;
  gameEditions?: readonly TitleDetailGameEdition[] | undefined;
  gameModes?: readonly string[] | undefined;
  gameRequirements?: readonly TitleDetailSystemRequirement[] | undefined;
  gameVersions?: readonly TitleDetailGameVersion[] | undefined;
  genres?: readonly string[] | undefined;
  hasTrailer?: boolean | undefined;
  id: string;
  isReleased?: boolean | undefined;
  engagementOpen?: boolean;
  kind: CatalogueMediaKind;
  language?: string | null | undefined;
  originalTitle?: string | null | undefined;
  overview?: string | null | undefined;
  platforms?: readonly string[] | undefined;
  posterUrl?: string | null | undefined;
  masterPosterUrl?: string | null;
  productionCompanies?: readonly TitleDetailCompany[] | undefined;
  publishers?: readonly TitleDetailCompany[] | undefined;
  relatedTitles?: readonly CatalogueTitleItem[] | undefined;
  releaseDateLabel?: string | null | undefined;
  releaseYear?: number | null | undefined;
  runtimeMinutes?: number | null | undefined;
  seasonId?: string;
  engagementHref?: string;
  seasons?: readonly TitleDetailSeason[] | undefined;
  seasonsCount?: number | null | undefined;
  slug: string;
  statusLabel?: string | null | undefined;
  themes?: readonly string[] | undefined;
  taxonomyLinks?: readonly { name: string; href: string }[];
  title: string;
  videos?: readonly TitleDetailVideo[] | undefined;
}
