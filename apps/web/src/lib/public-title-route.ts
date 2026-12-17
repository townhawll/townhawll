import {
  findPublicTitleDetail,
  findPublicTitleSummary,
} from "@townhawll/content/public-catalogue";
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

const readPublicTitleBySlug = cache((slug: string, kind: CatalogueMediaKind) =>
  findPublicTitleDetail(db, slug, kind),
);
const readPublicTitleSummary = cache((slug: string) =>
  findPublicTitleSummary(db, slug),
);

export async function getCanonicalTitleMetadata(
  slug: string,
  expectedKind?: CatalogueMediaKind,
): Promise<Metadata> {
  const detail =
    (expectedKind ? await readPublicTitleBySlug(slug, expectedKind) : null) ??
    (await readPublicTitleSummary(slug));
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
  if (expectedKind) {
    const detail = await readPublicTitleBySlug(slug, expectedKind);
    if (detail) return toTitleDetailData(detail);
  }
  const summary = await readPublicTitleSummary(slug);
  if (!summary) notFound();
  permanentRedirect(getCatalogueTitleHref(summary.kind, summary.slug));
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
