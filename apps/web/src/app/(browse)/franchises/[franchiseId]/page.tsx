import { Badge, buttonVariants } from "@townhawll/ui";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { buildBrowseHref } from "@/components/browse";
import {
  CatalogueGrid,
  getCatalogueKindLabel,
  TitleArtwork,
} from "@/components/catalogue";
import { getPublicFranchiseDetail } from "@/lib/public-browse";

export const dynamic = "force-dynamic";

const FRANCHISE_TYPE_LABELS: Readonly<Record<string, string>> = {
  FRANCHISE: "Franchise",
  SERIES: "Series",
  SHARED_UNIVERSE: "Shared Universe",
};

const readFranchise = cache((franchiseId: string, page: number) =>
  getPublicFranchiseDetail(franchiseId, page),
);

interface FranchiseDetailPageProps {
  params: Promise<{ franchiseId: string }>;
  searchParams: Promise<{ page?: string }>;
}

function parsePageParam(raw?: string): number {
  if (!raw) return 1;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

export async function generateMetadata({
  params,
}: FranchiseDetailPageProps): Promise<Metadata> {
  const { franchiseId } = await params;
  const franchise = await readFranchise(franchiseId, 1);
  if (!franchise) {
    return {
      robots: { follow: false, index: false },
      title: "Franchise not found — TownHawll",
    };
  }
  return {
    alternates: {
      canonical: `/franchises/${encodeURIComponent(franchise.id)}`,
    },
    title: `${franchise.name} — Franchises — TownHawll`,
  };
}

export default async function FranchiseDetailPage({
  params,
  searchParams,
}: FranchiseDetailPageProps) {
  const [{ franchiseId }, { page }] = await Promise.all([params, searchParams]);
  const currentPage = parsePageParam(page);
  const franchise = await readFranchise(franchiseId, currentPage);

  if (!franchise) {
    notFound();
  }

  const browseHref = buildBrowseHref({ franchises: [franchise.id] });
  const metaParts: string[] = [
    franchise.titleCount === 1 ? "1 title" : `${franchise.titleCount} titles`,
  ];
  if (franchise.kinds.length > 0) {
    metaParts.push(
      franchise.kinds.map((kind) => getCatalogueKindLabel(kind)).join(" · "),
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <Link
          className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground-muted transition-colors duration-fast hover:text-foreground"
          href="/franchises"
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          <span>All Franchises</span>
        </Link>

        <header className="flex flex-col gap-5 border-b border-border-subtle pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-center">
            {franchise.artworkUrl ? (
              <div className="w-40 shrink-0 sm:w-48">
                <TitleArtwork
                  alt={`${franchise.name} artwork`}
                  aspectRatio="landscape"
                  className="rounded-md"
                  kind={franchise.kinds[0]}
                  sizes="192px"
                  src={franchise.artworkUrl}
                />
              </div>
            ) : null}

            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="neutral">
                  {FRANCHISE_TYPE_LABELS[franchise.type] ?? "Franchise"}
                </Badge>
                <span className="text-xs text-foreground-muted">
                  {metaParts.join(" · ")}
                </span>
              </div>

              <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                {franchise.name}
              </h1>
            </div>
          </div>

          <Link
            className={buttonVariants({ size: "sm", variant: "secondary" })}
            href={browseHref}
          >
            <SlidersHorizontal aria-hidden="true" className="size-3.5" />
            <span>Filter in Browse</span>
          </Link>
        </header>
      </div>

      <CatalogueGrid
        emptyDescription="No published titles are currently linked to this franchise."
        emptyTitle="No titles found"
        items={franchise.items}
        showKind
        titleLines={1}
      />

      {franchise.totalPages > 1 ? (
        <nav
          aria-label="Franchise pagination"
          className="flex items-center justify-between border-t border-border-subtle pt-5"
        >
          {franchise.page > 1 ? (
            <Link
              className={buttonVariants({ size: "sm", variant: "secondary" })}
              href={`/franchises/${encodeURIComponent(franchise.id)}?page=${franchise.page - 1}`}
            >
              <ChevronLeft aria-hidden="true" className="size-3.5" />
              <span>Previous</span>
            </Link>
          ) : (
            <span
              aria-disabled="true"
              className={buttonVariants({
                className: "pointer-events-none opacity-40",
                size: "sm",
                variant: "secondary",
              })}
            >
              <ChevronLeft aria-hidden="true" className="size-3.5" />
              <span>Previous</span>
            </span>
          )}

          <span className="text-xs text-foreground-muted tabular-nums">
            Page {franchise.page} of {franchise.totalPages}
          </span>

          {franchise.page < franchise.totalPages ? (
            <Link
              className={buttonVariants({ size: "sm", variant: "secondary" })}
              href={`/franchises/${encodeURIComponent(franchise.id)}?page=${franchise.page + 1}`}
            >
              <span>Next</span>
              <ChevronRight aria-hidden="true" className="size-3.5" />
            </Link>
          ) : (
            <span
              aria-disabled="true"
              className={buttonVariants({
                className: "pointer-events-none opacity-40",
                size: "sm",
                variant: "secondary",
              })}
            >
              <span>Next</span>
              <ChevronRight aria-hidden="true" className="size-3.5" />
            </span>
          )}
        </nav>
      ) : null}
    </div>
  );
}
