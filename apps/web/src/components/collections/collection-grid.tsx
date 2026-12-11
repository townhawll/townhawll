import type { CollectionCard } from "@townhawll/content/collection-discovery";
import { Badge } from "@townhawll/ui";
import { Heart } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { collectionHref, visibilityLabel } from "@/lib/collection-ui";
import { CollectionCover } from "./collection-cover";

export function CollectionGrid({
  items,
  empty = "No collections to show.",
  manage,
  showVisibility = false,
}: {
  items: readonly CollectionCard[];
  empty?: string;
  manage?: (item: CollectionCard) => ReactNode;
  showVisibility?: boolean;
}) {
  if (items.length === 0)
    return (
      <p className="rounded-md border border-dashed border-border-default px-5 py-12 text-center text-sm text-foreground-secondary">
        {empty}
      </p>
    );
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-5 sm:gap-y-8 md:grid-cols-3">
      {items.map((item) => (
        <li key={item.id} className="relative min-w-0">
          <Link
            href={collectionHref(item.slug)}
            className="group block rounded-md focus-visible:outline-2 focus-visible:outline-offset-4"
          >
            <CollectionCover src={item.coverUrl} />
            <h3 className="mt-2 line-clamp-2 text-sm font-semibold leading-snug text-foreground group-hover:underline sm:text-base">
              {item.name}
            </h3>
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-secondary">
            {item.source === "EDITORIAL" && (
              <Badge variant="neutral">Official · TownHawll</Badge>
            )}
            {item.creator && (
              <Link
                className="max-w-full truncate hover:underline"
                href={`/u/${encodeURIComponent(item.creator.username)}`}
              >
                @{item.creator.username}
              </Link>
            )}
            <span>
              {item.titleCount} {item.titleCount === 1 ? "title" : "titles"}
            </span>
            <span
              className="inline-flex items-center gap-1"
              aria-label={`${item.likeCount} likes`}
            >
              <Heart aria-hidden="true" className="size-3" />
              {item.likeCount}
            </span>
            {showVisibility && (
              <Badge variant="neutral">
                {visibilityLabel(item.visibility)}
              </Badge>
            )}
          </div>
          {manage && (
            <div className="absolute top-2 right-2">{manage(item)}</div>
          )}
        </li>
      ))}
    </ul>
  );
}
