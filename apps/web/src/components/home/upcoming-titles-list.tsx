import { Calendar } from "lucide-react";
import Link from "next/link";

import {
  formatCatalogueMetaParts,
  getCatalogueTitleHref,
  TitleArtwork,
  type CatalogueTitleItem,
} from "@/components/catalogue";
import type { HomeContentFocus } from "./home-types";

export interface UpcomingTitlesListProps {
  focus: HomeContentFocus;
  items: readonly CatalogueTitleItem[];
  maxItems?: number | undefined;
}

export function UpcomingTitlesList({
  focus,
  items,
  maxItems = 6,
}: UpcomingTitlesListProps) {
  const visibleItems = items.slice(0, maxItems);
  if (visibleItems.length === 0) return null;

  return (
    <section aria-labelledby="coming-soon-heading" className="space-y-3.5">
      <div className="flex items-center gap-2">
        <Calendar
          aria-hidden="true"
          className="size-4 shrink-0 text-foreground-secondary"
        />
        <h2
          className="text-base font-semibold tracking-tight text-foreground sm:text-[17px]"
          id="coming-soon-heading"
        >
          Coming Soon
        </h2>
      </div>

      <div className="divide-y divide-border-subtle/70">
        {visibleItems.map((item) => {
          const href = getCatalogueTitleHref(item.kind, item.slug);
          const metaParts = formatCatalogueMetaParts(item, {
            showKind: focus !== "games",
          });
          const releaseLabel = item.releaseDateLabel?.trim() || null;
          const secondaryParts = releaseLabel
            ? [
                ...(focus !== "games"
                  ? formatCatalogueMetaParts(item, { showKind: true }).slice(
                      0,
                      1,
                    )
                  : []),
                releaseLabel,
              ]
            : metaParts;
          const artworkAlt = item.artworkAlt?.trim() || `${item.title} artwork`;

          return (
            <Link
              className="group flex items-center gap-3.5 py-2.5 transition-colors duration-fast first:pt-0 last:pb-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              href={href}
              key={item.id}
            >
              <div className="w-12 shrink-0 sm:w-14">
                <TitleArtwork
                  alt={artworkAlt}
                  aspectRatio="portrait"
                  className="transition-opacity duration-fast group-hover:opacity-90"
                  kind={item.kind}
                  sizes="56px"
                  src={item.artworkUrl}
                />
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <p className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground transition-colors duration-fast group-hover:text-accent sm:text-sm">
                  {item.title}
                </p>
                {secondaryParts.length > 0 ? (
                  <p className="text-[11px] leading-tight text-foreground-muted sm:text-xs">
                    {secondaryParts.join(" · ")}
                  </p>
                ) : null}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
