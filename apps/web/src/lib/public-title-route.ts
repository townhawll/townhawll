import { findPublicTitleDetail } from "@townhawll/content/public-catalogue";
import { db } from "@townhawll/db";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { cache } from "react";

import {
  getCatalogueTitleHref,
  type CatalogueMediaKind,
} from "@/components/catalogue";
import type { LibraryEntryState } from "@/components/library";
import { getTitleLibraryState } from "@/lib/library";
import { toTitleDetailData } from "@/lib/public-catalogue-adapters";

export const readPublicTitleBySlug = cache((slug: string) =>
  findPublicTitleDetail(db, slug),
);

export async function getCanonicalTitleMetadata(
  slug: string,
  expectedKind?: CatalogueMediaKind,
): Promise<Metadata> {
  const detail = await readPublicTitleBySlug(slug);
  if (!detail) {
    return {
      robots: { follow: false, index: false },
      title: "Title not found — TownHawll",
    };
  }

  const canonicalPath = getCatalogueTitleHref(detail.kind, detail.slug);
  const titleSuffix =
    typeof detail.releaseYear === "number" ? ` (${detail.releaseYear})` : "";
  const description = detail.overview?.trim()
    ? detail.overview.trim().slice(0, 160)
    : undefined;

  return {
    alternates: { canonical: canonicalPath },
    ...(description ? { description } : {}),
    title: `${detail.title}${titleSuffix} — TownHawll`,
    ...(expectedKind && detail.kind !== expectedKind
      ? { robots: { follow: true, index: false } }
      : {}),
  };
}

export async function resolveCanonicalTitleData(
  slug: string,
  expectedKind?: CatalogueMediaKind,
) {
  const detail = await readPublicTitleBySlug(slug);
  if (!detail) {
    notFound();
  }

  const canonicalHref = getCatalogueTitleHref(detail.kind, detail.slug);
  if (!expectedKind || detail.kind !== expectedKind || detail.slug !== slug) {
    permanentRedirect(canonicalHref);
  }

  return toTitleDetailData(detail);
}

export async function resolveTitleLibraryState(
  titleId: string,
  isAuthenticated: boolean,
): Promise<LibraryEntryState | undefined> {
  if (!isAuthenticated) return undefined;
  try {
    const state = await getTitleLibraryState(titleId);
    if (!state) return undefined;
    return {
      allowedStatuses: state.allowedStatuses,
      owned: state.owned,
      status: state.status,
    };
  } catch {
    return undefined;
  }
}
