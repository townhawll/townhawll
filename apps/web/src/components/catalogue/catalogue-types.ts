/**
 * Temporary presentation-only contracts for A2 public catalogue components.
 *
 * These types intentionally stay independent of generated Prisma models and
 * will be mapped from the finalized public catalogue read layer once it lands.
 */
export type CatalogueMediaKind = "GAME" | "MOVIE" | "SERIES";

export type CatalogueArtworkAspectRatio = "portrait" | "landscape";

export interface CatalogueTitleItem {
  artworkAlt?: string;
  artworkUrl?: string | null;
  id: string;
  interestedCount?: number | undefined;
  kind: CatalogueMediaKind;
  releaseDateLabel?: string | null;
  releaseYear?: number | null;
  slug: string;
  title: string;
}
