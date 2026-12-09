import { cn } from "@townhawll/ui";
import { Film } from "lucide-react";
import type { ReactNode } from "react";

import type { CatalogueArtworkAspectRatio } from "./catalogue-types";

export interface CatalogueEmptyStateProps {
  action?: ReactNode;
  className?: string | undefined;
  description?: string | undefined;
  title: string;
}

export function CatalogueEmptyState({
  action,
  className,
  description,
  title,
}: CatalogueEmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-md border border-border-subtle bg-surface-1 px-4 py-10 text-center",
        className,
      )}
      role="status"
    >
      <Film aria-hidden="true" className="size-5 text-foreground-disabled" />
      <p className="mt-3 text-sm font-medium text-foreground">{title}</p>
      {description ? (
        <p className="mt-1 max-w-md text-xs leading-5 text-foreground-muted">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function TitleCardSkeleton({
  aspectRatio = "portrait",
  className,
}: {
  aspectRatio?: CatalogueArtworkAspectRatio | undefined;
  className?: string | undefined;
}) {
  return (
    <div aria-hidden="true" className={cn("min-w-0", className)}>
      <div
        className={cn(
          "w-full animate-pulse rounded-sm bg-surface-2 motion-reduce:animate-none",
          aspectRatio === "landscape" ? "aspect-video" : "aspect-[2/3]",
        )}
      />
      <div className="mt-1.5 space-y-1">
        <div className="h-3.5 w-4/5 animate-pulse rounded-sm bg-surface-2 motion-reduce:animate-none" />
        <div className="h-3 w-1/2 animate-pulse rounded-sm bg-surface-2 motion-reduce:animate-none" />
      </div>
    </div>
  );
}

export function CompactTitleCardSkeleton({
  className,
}: {
  className?: string | undefined;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn("flex items-center gap-3 px-2 py-1.5", className)}
    >
      <div className="aspect-[2/3] w-10 shrink-0 animate-pulse rounded-sm bg-surface-2 motion-reduce:animate-none" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="h-3.5 w-3/4 animate-pulse rounded-sm bg-surface-2 motion-reduce:animate-none" />
        <div className="h-3 w-1/3 animate-pulse rounded-sm bg-surface-2 motion-reduce:animate-none" />
      </div>
    </div>
  );
}

export function CatalogueGridSkeleton({
  aspectRatio = "portrait",
  className,
  count = 12,
}: {
  aspectRatio?: CatalogueArtworkAspectRatio | undefined;
  className?: string | undefined;
  count?: number | undefined;
}) {
  return (
    <div
      aria-busy="true"
      aria-label="Loading catalogue"
      className={cn("@container", className)}
    >
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:gap-x-4 sm:gap-y-5 @[420px]:grid-cols-3 @[600px]:grid-cols-4 @[820px]:grid-cols-5 @[1040px]:grid-cols-6">
        {Array.from({ length: count }, (_, index) => (
          <TitleCardSkeleton aspectRatio={aspectRatio} key={index} />
        ))}
      </div>
    </div>
  );
}

export function CatalogueRowSkeleton({
  aspectRatio = "portrait",
  className,
  count = 6,
}: {
  aspectRatio?: CatalogueArtworkAspectRatio | undefined;
  className?: string | undefined;
  count?: number | undefined;
}) {
  return (
    <div
      aria-busy="true"
      aria-label="Loading catalogue row"
      className={className}
    >
      <div className="mb-3 flex items-center justify-between gap-4">
        <div className="h-5 w-36 animate-pulse rounded-sm bg-surface-2 motion-reduce:animate-none" />
      </div>
      <div className="flex gap-3 overflow-hidden sm:gap-4">
        {Array.from({ length: count }, (_, index) => (
          <TitleCardSkeleton
            aspectRatio={aspectRatio}
            className={cn(
              "shrink-0",
              aspectRatio === "landscape"
                ? "w-56 sm:w-64"
                : "w-32 sm:w-36 md:w-40",
            )}
            key={index}
          />
        ))}
      </div>
    </div>
  );
}
