import { franchiseTitleFilters } from "@townhawll/content/public-discovery";
import { Badge, buttonVariants } from "@townhawll/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { FranchiseTitleLayout } from "@/components/browse/franchise-title-layout";
import { CatalogueGrid } from "@/components/catalogue";
import { CollectionCover } from "@/components/collections/collection-cover";
import { ShareLinkButton } from "@/components/share-link-button";
import { getCurrentSession } from "@/lib/current-user";
import { getPublicFranchiseDetail } from "@/lib/public-browse";

export const dynamic = "force-dynamic";

const typeLabels = {
  FRANCHISE: "Franchise",
  SERIES: "Series",
  SHARED_UNIVERSE: "Shared universe",
};
type Props = {
  params: Promise<{ franchiseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { franchiseId } = await params;
  const franchise = await getPublicFranchiseDetail(franchiseId);
  if (!franchise)
    return {
      title: "Franchise not found — TownHawll",
      robots: { index: false },
    };
  return {
    title: `${franchise.name} — Franchises — TownHawll`,
    alternates: {
      canonical: `/franchises/${encodeURIComponent(franchise.id)}`,
    },
    ...(franchise.description && {
      description: franchise.description.slice(0, 160),
    }),
  };
}

export default async function FranchisePage({ params, searchParams }: Props) {
  const [{ franchiseId }, query, session] = await Promise.all([
    params,
    searchParams,
    getCurrentSession(),
  ]);
  const signedIn =
    session?.user.status === "ACTIVE" || session?.user.status === "RESTRICTED";
  const page =
    typeof query.page === "string" && /^\d{1,5}$/.test(query.page)
      ? Math.max(1, Number(query.page))
      : 1;
  const filters = {
    query: typeof query.q === "string" ? query.q.trim().slice(0, 150) : "",
    kind: franchiseTitleFilters.shape.kind.safeParse(query.kind).data ?? "all",
    sort:
      franchiseTitleFilters.shape.sort.safeParse(query.sort).data ?? "order",
    hideCompleted: signedIn && query.hide === "1",
  } as const;
  const franchise = await getPublicFranchiseDetail(
    franchiseId,
    { ...filters, page },
    session,
  );
  if (!franchise) notFound();

  const path = `/franchises/${encodeURIComponent(franchise.id)}`;
  function pageHref(next: number) {
    const params = new URLSearchParams();
    if (filters.query) params.set("q", filters.query);
    if (filters.kind !== "all") params.set("kind", filters.kind);
    if (filters.sort !== "order") params.set("sort", filters.sort);
    if (filters.hideCompleted) params.set("hide", "1");
    if (next > 1) params.set("page", String(next));
    const suffix = params.toString();
    return suffix ? `${path}?${suffix}` : path;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <Link
        href="/franchises"
        className="inline-block text-xs text-foreground-secondary hover:underline"
      >
        Franchises
      </Link>
      <FranchiseTitleLayout
        key={JSON.stringify(filters)}
        path={path}
        initial={filters}
        signedIn={signedIn}
      >
        <header className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,40%)] sm:gap-6">
          <div className="space-y-3">
            <h1 className="wrap-anywhere text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">
              {franchise.name}
            </h1>
            <div className="flex flex-wrap items-center gap-3 text-sm text-foreground-secondary">
              <Badge variant="neutral">{typeLabels[franchise.type]}</Badge>
              <span>
                {franchise.titleCount}{" "}
                {franchise.titleCount === 1 ? "title" : "titles"}
              </span>
            </div>
            {franchise.description && (
              <p className="max-w-2xl whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-foreground-secondary sm:text-base">
                {franchise.description}
              </p>
            )}
            <ShareLinkButton title={franchise.name} path={path} />
          </div>
          <CollectionCover src={franchise.artworkUrl} eager />
        </header>

        <section
          className="space-y-4 border-t border-border-subtle pt-5"
          aria-label="Franchise titles"
        >
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold">Titles</h2>
            <Badge variant="neutral">
              {franchise.totalCount}
              {franchise.totalCount !== franchise.titleCount
                ? ` of ${franchise.titleCount}`
                : ""}
            </Badge>
          </div>
          <CatalogueGrid
            items={franchise.items}
            showKind
            emptyTitle="No matching titles"
            emptyDescription="Try another search or change the filters."
          />
          {franchise.totalPages > 1 && (
            <nav
              aria-label="Franchise title pages"
              className="flex flex-wrap items-center justify-between gap-3 text-sm"
            >
              <span className="text-foreground-secondary">
                Page {franchise.page} of {franchise.totalPages}
              </span>
              <div className="flex gap-2">
                {franchise.page > 1 && (
                  <Link
                    className={buttonVariants({
                      variant: "secondary",
                      size: "sm",
                    })}
                    href={pageHref(franchise.page - 1)}
                  >
                    <ChevronLeft aria-hidden="true" className="size-4" />
                    Previous
                  </Link>
                )}
                {franchise.page < franchise.totalPages && (
                  <Link
                    className={buttonVariants({
                      variant: "secondary",
                      size: "sm",
                    })}
                    href={pageHref(franchise.page + 1)}
                  >
                    Next
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </Link>
                )}
              </div>
            </nav>
          )}
        </section>
      </FranchiseTitleLayout>
    </div>
  );
}
