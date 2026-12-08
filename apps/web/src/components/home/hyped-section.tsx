import { cn } from "@townhawll/ui";
import { Flame } from "lucide-react";

import {
  CatalogueEmptyState,
  TitleCard,
  type CatalogueTitleItem,
} from "@/components/catalogue";
import type { HomeContentFocus } from "./home-types";

export interface HypedSectionProps {
  className?: string | undefined;
  focus: HomeContentFocus;
  items: readonly CatalogueTitleItem[];
  maxItems?: number | undefined;
}

export function HypedSection({
  className,
  focus,
  items,
  maxItems = 10,
}: HypedSectionProps) {
  const visibleItems = items.slice(0, maxItems);
  const showKind = focus !== "games";

  return (
    <section
      aria-labelledby="hyped-heading"
      className={cn("min-w-0 space-y-3.5", className)}
    >
      <div className="flex items-center gap-2">
        <Flame
          aria-hidden="true"
          className="size-4 shrink-0 text-foreground sm:size-[18px]"
        />
        <h2
          className="text-[19px] font-semibold tracking-tight text-foreground sm:text-xl"
          id="hyped-heading"
        >
          Hyped
        </h2>
      </div>

      {visibleItems.length === 0 ? (
        <CatalogueEmptyState
          description="No hyped titles match this content focus yet."
          title="No hyped titles"
        />
      ) : (
        <div className="@container">
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:gap-x-3.5 sm:gap-y-5 @[420px]:grid-cols-3 @[600px]:grid-cols-4 @[760px]:grid-cols-5">
            {visibleItems.map((item, index) => (
              <TitleCard
                item={item}
                key={item.id}
                priority={index < 5}
                showKind={showKind}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
