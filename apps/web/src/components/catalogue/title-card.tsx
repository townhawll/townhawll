import { cn } from "@townhawll/ui";
import Link from "next/link";

import {
  formatCatalogueMetaParts,
  getCatalogueTitleHref,
} from "./catalogue-format";
import type {
  CatalogueArtworkAspectRatio,
  CatalogueTitleItem,
} from "./catalogue-types";
import { TitleArtwork } from "./title-artwork";
import { TitleLinkStatus } from "./title-link-status";

export interface TitleCardProps {
  aspectRatio?: CatalogueArtworkAspectRatio | undefined;
  className?: string | undefined;
  item: CatalogueTitleItem;
  priority?: boolean | undefined;
  showKind?: boolean | undefined;
  sizes?: string | undefined;
  titleLines?: 1 | 2 | undefined;
}

export function TitleCard({
  aspectRatio = "portrait",
  className,
  item,
  priority = false,
  showKind = true,
  sizes,
  titleLines = 1,
}: TitleCardProps) {
  const href = getCatalogueTitleHref(item.kind, item.slug);
  const metaParts = formatCatalogueMetaParts(item, { showKind });
  const artworkAlt = item.artworkAlt?.trim() || `${item.title} artwork`;

  return (
    <article className={cn("min-w-0", className)}>
      <Link
        className="group block rounded-sm focus-visible:outline-none"
        href={href}
        title={item.title}
      >
        <div className="relative">
          <TitleArtwork
            alt={artworkAlt}
            aspectRatio={aspectRatio}
            className="transition-opacity duration-fast group-hover:opacity-90 group-focus-visible:ring-2 group-focus-visible:ring-accent group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background"
            kind={item.kind}
            priority={priority}
            sizes={sizes}
            src={item.artworkUrl}
          />
          <TitleLinkStatus />
        </div>

        <div className="mt-1.5 min-w-0 space-y-0.5">
          <h3
            className={cn(
              "text-[13px] font-medium leading-snug text-foreground transition-colors duration-fast group-hover:text-accent sm:text-sm",
              titleLines === 2 ? "line-clamp-2" : "truncate",
            )}
          >
            {item.title}
          </h3>

          {metaParts.length > 0 ? (
            <p className="truncate text-[11px] leading-tight text-foreground-muted sm:text-xs">
              {metaParts.join(" · ")}
            </p>
          ) : null}
        </div>
      </Link>
    </article>
  );
}
