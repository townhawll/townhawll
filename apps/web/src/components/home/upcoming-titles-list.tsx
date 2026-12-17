"use client";

import type { UpcomingWindow } from "@townhawll/content/public-discovery";
import { Select } from "@townhawll/ui";
import { Flame } from "lucide-react";
import Link from "next/link";

import {
  formatCatalogueMetaParts,
  getCatalogueTitleHref,
  TitleArtwork,
  type CatalogueTitleItem,
} from "@/components/catalogue";
import type { HomeContentFocus } from "./home-types";

export const UPCOMING_WINDOW_OPTIONS: readonly {
  label: string;
  value: UpcomingWindow;
}[] = [
  { value: "week", label: "This Week" },
  { value: "month", label: "This Month" },
  { value: "quarter", label: "This Quarter" },
  { value: "year", label: "This Year" },
  { value: "all", label: "All Time" },
];

export function formatCompactInterestCount(count: number): string {
  if (count >= 1_000_000) {
    const formatted = (count / 1_000_000).toFixed(1).replace(/\.0$/, "");
    return `${formatted}M`;
  }
  if (count >= 1_000) {
    const formatted = (count / 1_000).toFixed(1).replace(/\.0$/, "");
    return `${formatted}K`;
  }
  return count.toLocaleString("en-US");
}

export interface UpcomingTitlesListProps {
  focus: HomeContentFocus;
  items: readonly CatalogueTitleItem[];
  maxItems?: number | undefined;
  onWindowChange?: ((nextWindow: UpcomingWindow) => void) | undefined;
  upcomingWindow?: UpcomingWindow | undefined;
}

export function UpcomingTitlesList({
  focus,
  items,
  maxItems = 5,
  onWindowChange,
  upcomingWindow = "all",
}: UpcomingTitlesListProps) {
  const visibleItems = items.slice(0, maxItems);
  if (visibleItems.length === 0 && upcomingWindow === "all") return null;

  return (
    <section aria-labelledby="most-interested-heading" className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Flame
            aria-hidden="true"
            className="size-4 shrink-0 text-foreground-secondary"
          />
          <h2
            className="truncate text-base font-semibold tracking-tight text-foreground sm:text-[17px]"
            id="most-interested-heading"
          >
            Most Interested
          </h2>
        </div>

        {onWindowChange ? (
          <Select<UpcomingWindow>
            aria-label="Filter upcoming timeframe"
            className="h-8 w-auto min-w-[7.25rem] bg-surface-1 text-xs"
            onValueChange={onWindowChange}
            options={UPCOMING_WINDOW_OPTIONS}
            value={upcomingWindow}
          />
        ) : null}
      </div>

      {visibleItems.length === 0 ? (
        <div className="rounded-xl border border-border-default bg-surface-1/60 px-3.5 py-5 text-center text-xs text-foreground-muted">
          No upcoming titles in this timeframe.
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleItems.map((item, index) => {
            const href = getCatalogueTitleHref(item.kind, item.slug);
            const metaParts = formatCatalogueMetaParts(item, {
              showKind: focus !== "games",
            });
            const releaseLabel = item.releaseDateLabel?.trim() || null;
            const secondaryParts = releaseLabel
              ? [
                  releaseLabel,
                  ...(focus !== "games"
                    ? formatCatalogueMetaParts(item, { showKind: true }).slice(
                        0,
                        1,
                      )
                    : []),
                ]
              : metaParts;
            const artworkAlt =
              item.artworkAlt?.trim() || `${item.title} artwork`;
            const interestedCount = item.interestedCount ?? 0;

            return (
              <Link
                className="group flex items-center gap-2 rounded-xl border border-border-default bg-surface-1/60 py-2.5 pr-3 pl-2 transition-colors duration-fast hover:border-border-strong hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                href={href}
                key={item.id}
              >
                <span
                  aria-hidden="true"
                  className="-mr-2.5 w-8 shrink-0 text-right text-[4.25rem] leading-[0.8] font-black tracking-tighter text-white/55 select-none tabular-nums"
                >
                  {index + 1}
                </span>

                <div className="relative z-10 w-11 shrink-0 sm:w-12">
                  <TitleArtwork
                    alt={artworkAlt}
                    aspectRatio="portrait"
                    className="rounded-md ring-1 ring-white/10 transition-opacity duration-fast group-hover:opacity-90"
                    kind={item.kind}
                    sizes="48px"
                    src={item.artworkUrl}
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-1 pl-1">
                  <p className="line-clamp-2 text-[13px] font-semibold leading-snug text-foreground transition-colors duration-fast group-hover:underline sm:text-sm">
                    {item.title}
                  </p>
                  {secondaryParts.length > 0 ? (
                    <p className="truncate text-[11px] leading-tight text-foreground-muted sm:text-xs">
                      {secondaryParts.join(" · ")}
                    </p>
                  ) : null}
                  <p className="inline-flex items-center gap-1 text-xs font-medium text-orange-400 tabular-nums">
                    <Flame aria-hidden="true" className="size-3.5 shrink-0" />
                    <span>
                      {formatCompactInterestCount(interestedCount)} Interested
                    </span>
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
