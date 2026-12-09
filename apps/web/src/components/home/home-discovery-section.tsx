import { cn } from "@townhawll/ui";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { TitleCard, type CatalogueTitleItem } from "@/components/catalogue";
import type { HomeContentFocus } from "./home-types";

export interface HomeDiscoverySectionProps {
  className?: string | undefined;
  description?: string | undefined;
  focus: HomeContentFocus;
  heading: string;
  items: readonly CatalogueTitleItem[];
  maxItems?: number | undefined;
  viewAllHref?: string | null | undefined;
}

export function HomeDiscoverySection({
  className,
  description,
  focus,
  heading,
  items,
  maxItems = 10,
  viewAllHref,
}: HomeDiscoverySectionProps) {
  const headingId = useId();
  const visibleItems = items.slice(0, maxItems);
  const showKind = focus !== "games";

  if (visibleItems.length === 0) return null;

  return (
    <section
      aria-labelledby={headingId}
      className={cn("min-w-0 space-y-3.5", className)}
    >
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <h2
            className="text-base font-semibold tracking-tight text-foreground sm:text-lg"
            id={headingId}
          >
            {heading}
          </h2>
          {description ? (
            <p className="text-xs text-foreground-muted">{description}</p>
          ) : null}
        </div>

        {viewAllHref ? (
          <Link
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-foreground-muted transition-colors duration-fast hover:text-foreground"
            href={viewAllHref}
          >
            <span>View all</span>
            <ChevronRight aria-hidden="true" className="size-3.5" />
          </Link>
        ) : null}
      </div>

      <div className="@container">
        <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:gap-x-3.5 sm:gap-y-5 @[420px]:grid-cols-3 @[600px]:grid-cols-4 @[760px]:grid-cols-5">
          {visibleItems.map((item) => (
            <TitleCard item={item} key={item.id} showKind={showKind} />
          ))}
        </div>
      </div>
    </section>
  );
}
