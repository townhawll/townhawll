"use client";

import { cn } from "@townhawll/ui";
import {
  ChevronDown,
  Compass,
  Layers,
  LayoutGrid,
  Tags,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import {
  isDiscoveryPathActive,
  isNavItemActive,
  type PublicDiscoveryTile,
  type PublicDiscoveryTileId,
} from "@/lib/public-navigation";

export const DISCOVERY_TILE_ICONS: Record<PublicDiscoveryTileId, LucideIcon> = {
  browse: Compass,
  categories: LayoutGrid,
  franchises: Layers,
  genres: Tags,
};

export function DiscoveryTileGrid({
  items,
  onNavigate,
  pathname,
  tileRefs,
}: Readonly<{
  items: readonly PublicDiscoveryTile[];
  onNavigate: () => void;
  pathname: string;
  tileRefs?: React.MutableRefObject<Array<HTMLAnchorElement | null>>;
}>) {
  const featured = items.filter((item) => item.featured);
  const secondary = items.filter((item) => !item.featured);
  const ordered = [...featured, ...secondary];

  function handleTileKeyDown(
    event: React.KeyboardEvent<HTMLAnchorElement>,
    index: number,
  ) {
    if (!tileRefs) return;
    const total = ordered.length;
    if (total === 0) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % total;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + total) % total;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = total - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      tileRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <div className="space-y-2">
      {featured.map((tile, idx) => {
        const Icon = DISCOVERY_TILE_ICONS[tile.id] ?? Compass;
        const active = isNavItemActive(pathname, tile.href, tile.exact);

        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={cn(
              "group flex flex-col items-center justify-center gap-2 rounded-lg border px-3 py-3.5 text-center transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-1",
              active
                ? "border-border-strong bg-surface-3 text-foreground"
                : "border-border-default bg-surface-2 text-foreground-secondary hover:border-border-strong hover:bg-surface-hover hover:text-foreground",
            )}
            href={tile.href}
            key={tile.id}
            onClick={onNavigate}
            onKeyDown={(event) => handleTileKeyDown(event, idx)}
            ref={(el) => {
              if (tileRefs) tileRefs.current[idx] = el;
            }}
          >
            <span
              className={cn(
                "flex size-8 items-center justify-center rounded-md transition-colors duration-fast",
                active
                  ? "bg-surface-hover text-foreground"
                  : "bg-surface-3 text-foreground-secondary group-hover:text-foreground",
              )}
            >
              <Icon aria-hidden="true" className="size-4" />
            </span>
            <span className="text-xs font-medium text-foreground">
              {tile.label}
            </span>
          </Link>
        );
      })}

      {secondary.length > 0 ? (
        <div className="grid grid-cols-3 gap-2">
          {secondary.map((tile, idx) => {
            const orderedIndex = featured.length + idx;
            const Icon = DISCOVERY_TILE_ICONS[tile.id] ?? LayoutGrid;
            const active = isNavItemActive(pathname, tile.href, tile.exact);

            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group flex flex-col items-center justify-center gap-2 rounded-lg border px-2 py-3 text-center transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-1",
                  active
                    ? "border-border-strong bg-surface-3 text-foreground"
                    : "border-border-default bg-surface-2 text-foreground-secondary hover:border-border-strong hover:bg-surface-hover hover:text-foreground",
                )}
                href={tile.href}
                key={tile.id}
                onClick={onNavigate}
                onKeyDown={(event) => handleTileKeyDown(event, orderedIndex)}
                ref={(el) => {
                  if (tileRefs) tileRefs.current[orderedIndex] = el;
                }}
              >
                <span
                  className={cn(
                    "flex size-8 items-center justify-center rounded-md transition-colors duration-fast",
                    active
                      ? "bg-surface-hover text-foreground"
                      : "bg-surface-3 text-foreground-secondary group-hover:text-foreground",
                  )}
                >
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <span className="truncate text-xs font-medium text-foreground">
                  {tile.label}
                </span>
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function DiscoveryNavPopover({
  items,
  label,
  pathname,
}: Readonly<{
  items: readonly PublicDiscoveryTile[];
  label: string;
  pathname: string;
}>) {
  const [openPathname, setOpenPathname] = useState<string | null>(null);
  const isOpen = openPathname === pathname;
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const tileRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const menuId = useId();

  const hasActiveChild = isDiscoveryPathActive(pathname, items);
  const activeChild = items.find((item) =>
    isNavItemActive(pathname, item.href, item.exact),
  );

  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpenPathname(null);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenPathname(null);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        aria-controls={menuId}
        aria-expanded={isOpen}
        aria-haspopup="true"
        className={cn(
          "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors duration-fast",
          hasActiveChild
            ? "bg-surface-2 text-foreground"
            : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
        )}
        onClick={() => setOpenPathname(isOpen ? null : pathname)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "Home") {
            event.preventDefault();
            if (isOpen) {
              tileRefs.current[0]?.focus();
            } else {
              setOpenPathname(pathname);
              requestAnimationFrame(() => tileRefs.current[0]?.focus());
            }
          } else if (event.key === "ArrowUp" || event.key === "End") {
            event.preventDefault();
            const lastIdx = items.length - 1;
            if (isOpen) {
              tileRefs.current[lastIdx]?.focus();
            } else {
              setOpenPathname(pathname);
              requestAnimationFrame(() => tileRefs.current[lastIdx]?.focus());
            }
          }
        }}
        ref={triggerRef}
        type="button"
      >
        <Compass aria-hidden="true" className="size-4 shrink-0" />
        <span>{label}</span>
        {activeChild && !activeChild.featured ? (
          <span className="hidden text-xs font-normal text-foreground-muted lg:inline">
            · {activeChild.label}
          </span>
        ) : null}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3.5 text-foreground-muted transition-transform duration-fast",
            isOpen && "rotate-180",
          )}
        />
      </button>

      {isOpen ? (
        <div
          aria-label="Discovery navigation"
          className="absolute left-0 z-50 mt-2 w-[min(calc(100vw-2rem),21.5rem)] rounded-xl border border-border-default bg-surface-1 p-3 shadow-overlay"
          id={menuId}
          role="region"
        >
          <DiscoveryTileGrid
            items={items}
            onNavigate={() => setOpenPathname(null)}
            pathname={pathname}
            tileRefs={tileRefs}
          />
        </div>
      ) : null}
    </div>
  );
}
