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
  switch (kind) {
    case "GAME":
      return `/games/${encodedSlug}`;
    case "MOVIE":
      return `/movies/${encodedSlug}`;
    case "SERIES":
      return `/series/${encodedSlug}`;
  }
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
