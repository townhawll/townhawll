import { Badge, cn } from "@townhawll/ui";
import { Flame } from "lucide-react";
import Image from "next/image";
import { Suspense } from "react";

import { getCatalogueKindLabel, TitleArtwork } from "@/components/catalogue";
import { ArtworkZoom } from "@/components/catalogue/artwork-zoom";
import { PUBLIC_CONTAINER_CLASS } from "@/components/shell/public-layout";
import { getTitleInterestCount } from "@/lib/library";
import { getCurrentSession } from "@/lib/current-user";
import { resolveTitleLibraryState } from "@/lib/public-title-route";
import { TitleActionPanel, TitleTrailerButton } from "./title-action-panel";
import { buildTitleHeroMetaItems } from "./title-detail-format";
import type { TitleDetailData, TitleDetailFact } from "./title-detail-types";

async function TitleInterestBadge({
  titleId,
  className,
}: {
  titleId: string;
  className?: string;
}) {
  const count = await getTitleInterestCount(titleId).catch(() => null);
  if (count === null) return null;
  return (
    <div className={cn("flex justify-end", className)}>
      <p className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-3 py-1.5 text-xs font-medium text-white tabular-nums">
        <Flame aria-hidden="true" className="size-3.5 text-orange-300" />
        <span>{count.toLocaleString("en")} interested</span>
      </p>
    </div>
  );
}

export function TitleMetaGrid({
  className,
  items,
}: {
  className?: string | undefined;
  items: readonly TitleDetailFact[];
}) {
  if (items.length === 0) return null;

  return (
    <dl className={cn("flex flex-wrap gap-x-6 gap-y-2 pt-1", className)}>
      {items.map((item) => (
        <div className="min-w-0" key={item.label}>
          <dt className="text-[11px] font-medium uppercase tracking-wider text-foreground-muted">
            {item.label}
          </dt>
          <dd className="mt-0.5 text-xs font-medium text-foreground sm:text-sm">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function TitleIdentityBlock({ data }: { data: TitleDetailData }) {
  const kindLabel = getCatalogueKindLabel(data.kind);
  const heroMeta = buildTitleHeroMetaItems(data);

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="neutral">{kindLabel}</Badge>
        {typeof data.releaseYear === "number" &&
        Number.isInteger(data.releaseYear) ? (
          <span className="text-xs font-medium text-foreground-secondary sm:text-sm">
            {data.releaseYear}
          </span>
        ) : null}
        {data.ageRating?.trim() ? (
          <span className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-foreground-secondary">
            {data.ageRating.trim()}
          </span>
        ) : null}
      </div>

      <div className="min-w-0">
        <h1 className="text-2xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-4xl lg:text-[42px]">
          {data.title}
        </h1>
        {data.originalTitle?.trim() &&
        data.originalTitle.trim() !== data.title.trim() ? (
          <p className="mt-1.5 text-xs text-foreground-muted sm:text-sm">
            {data.originalTitle.trim()}
          </p>
        ) : null}
      </div>

      <TitleMetaGrid items={heroMeta} />
    </div>
  );
}

export function TitleHero({
  data,
  isLibraryBackendAvailable = false,
}: {
  data: TitleDetailData;
  isLibraryBackendAvailable?: boolean | undefined;
}) {
  const trimmedBackdrop = data.backdropUrl?.trim() || null;
  const isRemoteBackdrop = Boolean(
    trimmedBackdrop && /^https?:\/\//i.test(trimmedBackdrop),
  );
  const hasBackdrop = Boolean(trimmedBackdrop);
  const videos = data.videos ?? [];

  return (
    <section aria-label={`${data.title} overview`} className="w-full">
      {hasBackdrop && trimmedBackdrop ? (
        <div className="relative left-1/2 -mt-6 h-[min(56.25vw,78vh)] min-h-[340px] w-screen -translate-x-1/2 overflow-hidden bg-background md:-mt-8">
          <Image
            alt=""
            className="object-cover object-center"
            fill
            preload
            sizes="100vw"
            src={trimmedBackdrop}
            unoptimized={isRemoteBackdrop}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[28%] bg-gradient-to-t from-background via-background/50 via-40% to-transparent"
          />

          <Suspense>
            <TitleInterestBadge
              titleId={data.id}
              className={cn(
                "pointer-events-none absolute inset-x-0 top-3 z-20 sm:top-5",
                PUBLIC_CONTAINER_CLASS,
              )}
            />
          </Suspense>

          {videos.length > 0 ? (
            <div className="relative z-10 flex h-full items-center justify-center">
              <TitleTrailerButton title={data.title} videos={videos} />
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className={cn(
          "relative z-10",
          hasBackdrop ? "-mt-32 sm:-mt-40 lg:-mt-44" : "pt-2 md:pt-4",
        )}
      >
        {!hasBackdrop ? (
          <Suspense>
            <TitleInterestBadge titleId={data.id} className="mb-4" />
          </Suspense>
        ) : null}
        <div className="flex flex-col gap-6 border-b border-border-subtle pb-8 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <div className="flex min-w-0 flex-1 flex-col gap-5 sm:flex-row sm:items-end sm:gap-6">
            <div className="w-28 shrink-0 sm:w-36 md:w-44 lg:w-48">
              <ArtworkZoom
                src={data.masterPosterUrl}
                label={`${data.title} poster`}
              >
                <TitleArtwork
                  alt={`${data.title} poster`}
                  aspectRatio="portrait"
                  className="shadow-overlay ring-1 ring-white/10"
                  kind={data.kind}
                  priority
                  sizes="(max-width: 640px) 112px, (max-width: 1024px) 144px, 192px"
                  src={data.posterUrl}
                />
              </ArtworkZoom>
            </div>

            <div className="min-w-0 flex-1 pb-0.5">
              <TitleIdentityBlock data={data} />
            </div>
          </div>

          <Suspense
            fallback={
              <div
                aria-busy="true"
                aria-label="Loading title actions"
                className="h-10 shrink-0 rounded-lg bg-surface-1 lg:w-56"
              />
            }
          >
            <TitleHeroActions
              data={data}
              isLibraryBackendAvailable={isLibraryBackendAvailable}
              showTrailer={!hasBackdrop}
            />
          </Suspense>
        </div>
      </div>
    </section>
  );
}

async function TitleHeroActions({
  data,
  isLibraryBackendAvailable,
  showTrailer,
}: {
  data: TitleDetailData;
  isLibraryBackendAvailable: boolean;
  showTrailer: boolean;
}) {
  const session = await getCurrentSession();
  const isAuthenticated = Boolean(session?.user.id);
  const initialLibraryState = await resolveTitleLibraryState(
    data.id,
    isAuthenticated,
  );
  return (
    <TitleActionPanel
      className="shrink-0 lg:pb-0.5"
      data={data}
      initialLibraryState={initialLibraryState}
      isAuthenticated={isAuthenticated}
      isLibraryBackendAvailable={isLibraryBackendAvailable}
      showTrailer={showTrailer}
    />
  );
}
