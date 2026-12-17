"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { TitleArtwork } from "@/components/catalogue";
import { SeasonWatchButton } from "./season-watch-button";
import { SectionBlock } from "./section-block";
import type { TitleDetailSeason } from "./title-detail-types";

export interface TitleSeasonsRowProps {
  fallbackPosterUrl?: string | null | undefined;
  slug: string;
  titleId: string;
  engagement?: Record<
    string,
    {
      watched: boolean;
      canChangeWatch?: boolean;
      watchLoginHref?: string | undefined;
      reviews: number;
      votes: readonly { category: string; colour: string; count: number }[];
    }
  >;
  seasons: readonly TitleDetailSeason[];
}

function formatSeasonYear(airDate?: string | null): string | null {
  const trimmed = airDate?.trim();
  if (!trimmed || trimmed.length < 4) return null;
  const year = trimmed.slice(0, 4);
  return /^\d{4}$/.test(year) ? year : null;
}

export function TitleSeasonsRow({
  fallbackPosterUrl,
  slug,
  titleId,
  engagement,
  seasons,
}: TitleSeasonsRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = useState({
    canLeft: false,
    canRight: false,
  });

  const updateScrollState = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const canLeft = element.scrollLeft > 4;
    const canRight =
      element.scrollLeft + element.clientWidth < element.scrollWidth - 4;
    setScrollState((prev) =>
      prev.canLeft === canLeft && prev.canRight === canRight
        ? prev
        : { canLeft, canRight },
    );
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(updateScrollState);
    window.addEventListener("resize", updateScrollState);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateScrollState);
    };
  }, [seasons.length, updateScrollState]);

  function scrollByDirection(direction: -1 | 1) {
    const element = scrollRef.current;
    if (!element) return;
    const distance = Math.max(280, Math.round(element.clientWidth * 0.75));
    element.scrollBy({
      behavior: "smooth",
      left: direction * distance,
    });
  }

  if (seasons.length === 0) return null;

  const isScrollable = scrollState.canLeft || scrollState.canRight;

  return (
    <SectionBlock
      action={
        isScrollable ? (
          <div className="hidden items-center gap-1 sm:flex">
            <button
              aria-label="Scroll Seasons left"
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border border-border-default bg-surface-2 text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
              disabled={!scrollState.canLeft}
              onClick={() => scrollByDirection(-1)}
              type="button"
            >
              <ChevronLeft aria-hidden="true" className="size-4" />
            </button>
            <button
              aria-label="Scroll Seasons right"
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border border-border-default bg-surface-2 text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
              disabled={!scrollState.canRight}
              onClick={() => scrollByDirection(1)}
              type="button"
            >
              <ChevronRight aria-hidden="true" className="size-4" />
            </button>
          </div>
        ) : null
      }
      heading="Seasons"
      headingId="title-seasons-heading"
    >
      <div
        className="no-scrollbar -mx-1 flex snap-x snap-proximity gap-4 overflow-x-auto px-1 pb-1"
        onScroll={updateScrollState}
        ref={scrollRef}
      >
        {seasons.map((season) => {
          const summary = engagement?.[season.id];
          const isWatched = summary?.watched === true;
          const title = season.name?.trim() || `Season ${season.seasonNumber}`;
          const year = formatSeasonYear(season.airDate);
          const epLabel =
            typeof season.episodeCount === "number" &&
            Number.isInteger(season.episodeCount)
              ? `${season.episodeCount} ${season.episodeCount === 1 ? "Episode" : "Episodes"}`
              : null;
          const metaLine = [year, epLabel].filter(Boolean).join(" • ");

          return (
            <article
              className="relative flex w-[280px] shrink-0 snap-start rounded-xl border border-border-default bg-surface-1 hover:bg-surface-hover sm:w-[310px]"
              key={season.id}
            >
              {summary && (
                <div className="absolute top-2.5 right-2.5 z-10">
                  <SeasonWatchButton
                    compact
                    titleId={titleId}
                    seasonId={season.id}
                    seasonName={title}
                    watched={isWatched}
                    canChange={summary.canChangeWatch === true}
                    loginHref={summary.watchLoginHref}
                  />
                </div>
              )}
              <Link
                href={`/series/${encodeURIComponent(slug)}/seasons/${season.seasonNumber}`}
                className="flex min-w-0 flex-1 flex-col gap-3 rounded-xl p-3.5 focus-visible:outline-2 focus-visible:-outline-offset-2"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-16 shrink-0 sm:w-20">
                    <TitleArtwork
                      alt={`${title} poster`}
                      aspectRatio="portrait"
                      className="rounded-md ring-1 ring-white/10"
                      kind="SERIES"
                      sizes="80px"
                      src={season.posterUrl ?? fallbackPosterUrl}
                    />
                  </div>

                  <div className="min-w-0 flex-1 pr-8">
                    <h3 className="truncate text-sm font-semibold text-foreground sm:text-base">
                      {title}
                    </h3>
                    {metaLine ? (
                      <p className="mt-1 text-xs font-medium text-foreground-secondary">
                        {metaLine}
                      </p>
                    ) : null}
                    {summary && (
                      <p className="mt-1 text-xs text-foreground-muted tabular-nums">
                        {summary.reviews.toLocaleString("en")}{" "}
                        {summary.reviews === 1 ? "Review" : "Reviews"}
                      </p>
                    )}
                  </div>
                </div>

                {Boolean(summary?.votes.some(({ count }) => count > 0)) && (
                  <div
                    aria-hidden="true"
                    className="flex h-1.5 w-full items-center overflow-hidden rounded-full bg-surface-3"
                  >
                    {summary?.votes
                      .filter(({ count }) => count > 0)
                      .map((segment) => (
                        <span
                          className="h-full "
                          key={segment.category}
                          style={{
                            backgroundColor: segment.colour,
                            flexGrow: segment.count,
                          }}
                        />
                      ))}
                  </div>
                )}
              </Link>
            </article>
          );
        })}
      </div>
    </SectionBlock>
  );
}
