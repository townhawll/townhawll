import { cn } from "@townhawll/ui";
import Link from "next/link";

import {
  formatCatalogueMetaParts,
  getCatalogueTitleHref,
} from "./catalogue-format";
import type { CatalogueTitleItem } from "./catalogue-types";
import { TitleArtwork } from "./title-artwork";

export interface CompactTitleCardProps {
  className?: string | undefined;
  item: CatalogueTitleItem;
  showKind?: boolean | undefined;
}

export function CompactTitleCard({
  className,
  item,
  showKind = true,
}: CompactTitleCardProps) {
  const href = getCatalogueTitleHref(item.kind, item.slug);
  const metaParts = formatCatalogueMetaParts(item, { showKind });
  const artworkAlt = item.artworkAlt?.trim() || `${item.title} artwork`;

  return (
    <Link
      className={cn(
        "group flex min-w-0 items-center gap-3 rounded-sm px-2 py-1.5 transition-colors duration-fast hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
      href={href}
      title={item.title}
    >
      <div className="w-10 shrink-0">
        <TitleArtwork
          alt={artworkAlt}
          aspectRatio="portrait"
          kind={item.kind}
          sizes="40px"
          src={item.artworkUrl}
        />
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium leading-snug text-foreground transition-colors duration-fast group-hover:text-accent sm:text-sm">
          {item.title}
        </p>
        {metaParts.length > 0 ? (
          <p className="mt-0.5 truncate text-[11px] leading-tight text-foreground-muted sm:text-xs">
            {metaParts.join(" · ")}
          </p>
        ) : null}
      </div>
    </Link>
  );
}
