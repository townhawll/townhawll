import type { CatalogueMediaKind, CatalogueTitleItem } from "./catalogue-types";

const KIND_LABELS: Record<CatalogueMediaKind, string> = {
  GAME: "Game",
  MOVIE: "Movie",
  SERIES: "Show",
};

export function getCatalogueKindLabel(kind: CatalogueMediaKind): string {
  return KIND_LABELS[kind];
}

export function getCatalogueTitleHref(
  kind: CatalogueMediaKind,
  slug: string,
): string {
  const encodedSlug = encodeURIComponent(slug);
  return kind === "GAME" ? `/games/${encodedSlug}` : `/screen/${encodedSlug}`;
}

export function formatCatalogueMetaParts(
  item: Pick<CatalogueTitleItem, "kind" | "releaseYear">,
  options: { showKind?: boolean } = {},
): string[] {
  const parts: string[] = [];

  if (options.showKind) {
    parts.push(getCatalogueKindLabel(item.kind));
  }

  if (
    typeof item.releaseYear === "number" &&
    Number.isInteger(item.releaseYear) &&
    item.releaseYear > 0
  ) {
    parts.push(String(item.releaseYear));
  }

  return parts;
}
