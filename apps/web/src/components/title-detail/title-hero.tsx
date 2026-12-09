import { Badge, cn } from "@townhawll/ui";
import Image from "next/image";

import { getCatalogueKindLabel, TitleArtwork } from "@/components/catalogue";
import { PUBLIC_CONTAINER_CLASS } from "@/components/shell/public-layout";
import { TitleActionPanel, TitleTrailerButton } from "./title-action-panel";
import { buildTitleHeroMetaItems } from "./title-detail-format";
import type { TitleDetailData, TitleDetailFact } from "./title-detail-types";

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
  initialLibraryState,
  isAuthenticated = false,
  isLibraryBackendAvailable = false,
}: {
  data: TitleDetailData;
  initialLibraryState?:
    import("@/components/library").LibraryEntryState | undefined;
  isAuthenticated?: boolean | undefined;
  isLibraryBackendAvailable?: boolean | undefined;
}) {
  const trimmedBackdrop = data.backdropUrl?.trim() || null;
  const isRemoteBackdrop = Boolean(
    trimmedBackdrop && /^https?:\/\//i.test(trimmedBackdrop),
  );
  const hasBackdrop = Boolean(trimmedBackdrop);

  return (
    <section aria-label={`${data.title} overview`} className="w-full">
      {hasBackdrop && trimmedBackdrop ? (
        <div className="relative h-[260px] w-full overflow-hidden bg-surface-1 sm:h-[380px] md:h-[460px] lg:h-[520px] xl:h-[560px]">
          <Image
            alt=""
            className="object-cover object-center"
            fill
            priority
            sizes="100vw"
            src={trimmedBackdrop}
            unoptimized={isRemoteBackdrop}
          />
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-background/55 to-transparent"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-background via-background/55 to-transparent"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-background/65 via-background/20 to-transparent"
          />

          {data.hasTrailer ? (
            <div
              className={cn(
                "relative z-10 flex h-full items-start justify-end pt-4 sm:items-center sm:justify-center sm:pt-0",
                PUBLIC_CONTAINER_CLASS,
              )}
            >
              <TitleTrailerButton />
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className={cn(
          "relative z-10",
          PUBLIC_CONTAINER_CLASS,
          hasBackdrop ? "-mt-24 sm:-mt-32 lg:-mt-36" : "pt-6 md:pt-10",
        )}
      >
        <div className="flex flex-col gap-6 border-b border-border-subtle pb-8 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <div className="flex min-w-0 flex-1 flex-col gap-5 sm:flex-row sm:items-end sm:gap-6">
            <div className="w-28 shrink-0 sm:w-36 md:w-44 lg:w-48">
              <TitleArtwork
                alt={`${data.title} poster`}
                aspectRatio="portrait"
                className="shadow-overlay ring-1 ring-white/10"
                kind={data.kind}
                priority
                sizes="(max-width: 640px) 112px, (max-width: 1024px) 144px, 192px"
                src={data.posterUrl}
              />
            </div>

            <div className="min-w-0 flex-1 pb-0.5">
              <TitleIdentityBlock data={data} />
            </div>
          </div>

          <TitleActionPanel
            className="shrink-0 lg:pb-0.5"
            data={data}
            initialLibraryState={initialLibraryState}
            isAuthenticated={isAuthenticated}
            isLibraryBackendAvailable={isLibraryBackendAvailable}
            showTrailer={!hasBackdrop}
          />
        </div>
      </div>
    </section>
  );
}
