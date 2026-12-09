"use client";

import { cn } from "@townhawll/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { CatalogueEmptyState, CatalogueRowSkeleton } from "./catalogue-states";
import type {
  CatalogueArtworkAspectRatio,
  CatalogueTitleItem,
} from "./catalogue-types";
import { TitleCard } from "./title-card";

export interface CatalogueRowProps {
  aspectRatio?: CatalogueArtworkAspectRatio | undefined;
  className?: string | undefined;
  description?: string | undefined;
  emptyAction?: ReactNode;
  emptyDescription?: string | undefined;
  emptyTitle?: string | undefined;
  heading: string;
  isLoading?: boolean | undefined;
  items: readonly CatalogueTitleItem[];
  showKind?: boolean | undefined;
  titleLines?: 1 | 2 | undefined;
  viewAllHref?: string | null | undefined;
  viewAllLabel?: string | undefined;
}

export function CatalogueRow({
  aspectRatio = "portrait",
  className,
  description,
  emptyAction,
  emptyDescription,
  emptyTitle = "Nothing to show yet",
  heading,
  isLoading = false,
  items,
  showKind = true,
  titleLines = 1,
  viewAllHref,
  viewAllLabel = "View all",
}: CatalogueRowProps) {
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
  }, [items.length, updateScrollState]);

  function scrollByDirection(direction: -1 | 1) {
    const element = scrollRef.current;
    if (!element) return;
    const distance = Math.max(240, Math.round(element.clientWidth * 0.75));
    element.scrollBy({
      behavior: "smooth",
      left: direction * distance,
    });
  }

  if (isLoading) {
    return (
      <CatalogueRowSkeleton aspectRatio={aspectRatio} className={className} />
    );
  }

  const trimmedViewAllHref = viewAllHref?.trim() || null;

  return (
    <section className={cn("min-w-0", className)}>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold tracking-tight text-foreground sm:text-[19px]">
            {heading}
          </h2>
          {description ? (
            <p className="mt-0.5 text-xs text-foreground-muted sm:text-sm">
              {description}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {trimmedViewAllHref ? (
            <Link
              className="text-xs font-medium text-foreground-secondary transition-colors duration-fast hover:text-foreground sm:text-sm"
              href={trimmedViewAllHref}
            >
              {viewAllLabel}
            </Link>
          ) : null}

          {items.length > 0 ? (
            <div className="hidden items-center gap-1 sm:flex">
              <button
                aria-label={`Scroll ${heading} left`}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border border-border-default bg-surface-2 text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                disabled={!scrollState.canLeft}
                onClick={() => scrollByDirection(-1)}
                type="button"
              >
                <ChevronLeft aria-hidden="true" className="size-4" />
              </button>
              <button
                aria-label={`Scroll ${heading} right`}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border border-border-default bg-surface-2 text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                disabled={!scrollState.canRight}
                onClick={() => scrollByDirection(1)}
                type="button"
              >
                <ChevronRight aria-hidden="true" className="size-4" />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {items.length === 0 ? (
        <CatalogueEmptyState
          action={emptyAction}
          description={emptyDescription}
          title={emptyTitle}
        />
      ) : (
        <div
          className="no-scrollbar -mx-1 flex snap-x snap-proximity gap-3 overflow-x-auto px-1 pb-1 sm:gap-4"
          onScroll={updateScrollState}
          ref={scrollRef}
        >
          {items.map((item) => (
            <TitleCard
              aspectRatio={aspectRatio}
              className={cn(
                "shrink-0 snap-start",
                aspectRatio === "landscape"
                  ? "w-56 sm:w-64"
                  : "w-32 sm:w-36 md:w-40",
              )}
              item={item}
              key={item.id}
              showKind={showKind}
              sizes={aspectRatio === "landscape" ? "256px" : "160px"}
              titleLines={titleLines}
            />
          ))}
        </div>
      )}
    </section>
  );
}
