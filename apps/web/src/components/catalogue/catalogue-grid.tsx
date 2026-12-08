import { cn } from "@townhawll/ui";
import type { ReactNode } from "react";

import { CatalogueEmptyState, CatalogueGridSkeleton } from "./catalogue-states";
import type {
  CatalogueArtworkAspectRatio,
  CatalogueTitleItem,
} from "./catalogue-types";
import { TitleCard } from "./title-card";

export interface CatalogueGridProps {
  aspectRatio?: CatalogueArtworkAspectRatio | undefined;
  className?: string | undefined;
  emptyAction?: ReactNode;
  emptyDescription?: string | undefined;
  emptyTitle?: string | undefined;
  isLoading?: boolean | undefined;
  items: readonly CatalogueTitleItem[];
  showKind?: boolean | undefined;
  skeletonCount?: number | undefined;
  titleLines?: 1 | 2 | undefined;
}

export function CatalogueGrid({
  aspectRatio = "portrait",
  className,
  emptyAction,
  emptyDescription,
  emptyTitle = "No titles found",
  isLoading = false,
  items,
  showKind = true,
  skeletonCount = 12,
  titleLines = 1,
}: CatalogueGridProps) {
  if (isLoading) {
    return (
      <CatalogueGridSkeleton
        aspectRatio={aspectRatio}
        className={className}
        count={skeletonCount}
      />
    );
  }

  if (items.length === 0) {
    return (
      <CatalogueEmptyState
        action={emptyAction}
        className={className}
        description={emptyDescription}
        title={emptyTitle}
      />
    );
  }

  return (
    <div className={cn("@container", className)}>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:gap-x-4 sm:gap-y-5 @[420px]:grid-cols-3 @[600px]:grid-cols-4 @[820px]:grid-cols-5 @[1040px]:grid-cols-6">
        {items.map((item) => (
          <TitleCard
            aspectRatio={aspectRatio}
            item={item}
            key={item.id}
            showKind={showKind}
            titleLines={titleLines}
          />
        ))}
      </div>
    </div>
  );
}
