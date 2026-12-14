"use client";

import { cn } from "@townhawll/ui";
import { Check, MoreHorizontal, PackageCheck, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import {
  formatCatalogueMetaParts,
  getCatalogueKindLabel,
  getCatalogueTitleHref,
  TitleArtwork,
} from "@/components/catalogue";
import { ReviewRatingBadge } from "@/components/title-detail/title-review-row";

import {
  getAvailableStatusesForTitle,
  LIBRARY_STATUS_LABELS,
} from "./library-helpers";
import type { LibraryEntryItem, LibraryTrackingStatus } from "./library-types";

interface LibraryCardMenuProps {
  entry: LibraryEntryItem;
  isPending: boolean;
  onRemove: (entryId: string) => void;
  onSetStatus: (entryId: string, status: LibraryTrackingStatus | null) => void;
  onToggleOwned: (entryId: string) => void;
  subtleOnDesktop?: boolean;
}

export function LibraryCardMenu({
  entry,
  isPending,
  onRemove,
  onSetStatus,
  onToggleOwned,
  subtleOnDesktop = true,
}: LibraryCardMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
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

  const availableStatuses = getAvailableStatusesForTitle(
    entry.item.kind,
    entry.isReleased,
  );

  return (
    <div className="relative" ref={containerRef}>
      <button
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label={`Manage ${entry.item.title}`}
        className={cn(
          "inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-white/15 bg-black/75 text-white/90 transition-opacity duration-fast hover:bg-black/90 hover:text-white focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
          subtleOnDesktop
            ? isOpen
              ? "opacity-100"
              : "opacity-100 sm:opacity-0 sm:group-hover/card:opacity-100 sm:group-focus-within/card:opacity-100"
            : "border-border-default bg-surface-1 text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
        )}
        disabled={isPending}
        onClick={() => setIsOpen((prev) => !prev)}
        ref={triggerRef}
        type="button"
      >
        <MoreHorizontal aria-hidden="true" className="size-4" />
      </button>

      {isOpen ? (
        <div
          aria-label={`Actions for ${entry.item.title}`}
          className="absolute right-0 z-50 mt-1 w-44 rounded-lg border border-border-default bg-surface-2 p-1 shadow-overlay"
          role="menu"
        >
          {availableStatuses.map((statusOption) => {
            const selected = entry.status === statusOption;
            return (
              <button
                aria-checked={selected}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors duration-fast",
                  selected
                    ? "bg-surface-3 text-foreground"
                    : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                )}
                key={statusOption}
                onClick={() => {
                  setIsOpen(false);
                  onSetStatus(entry.id, selected ? null : statusOption);
                }}
                role="menuitemradio"
                type="button"
              >
                <span>{LIBRARY_STATUS_LABELS[statusOption]}</span>
                {selected ? (
                  <Check aria-hidden="true" className="size-3.5" />
                ) : null}
              </button>
            );
          })}

          {entry.item.kind === "GAME" ? (
            <>
              <div className="my-1 border-t border-border-subtle" />
              <button
                aria-checked={entry.owned}
                className="flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
                onClick={() => {
                  setIsOpen(false);
                  onToggleOwned(entry.id);
                }}
                role="menuitemcheckbox"
                type="button"
              >
                <span className="flex items-center gap-1.5">
                  <PackageCheck aria-hidden="true" className="size-3.5" />
                  <span>Owned</span>
                </span>
                {entry.owned ? (
                  <Check
                    aria-hidden="true"
                    className="size-3.5 text-foreground"
                  />
                ) : null}
              </button>
            </>
          ) : null}

          <div className="my-1 border-t border-border-subtle" />
          <button
            className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-foreground-muted transition-colors duration-fast hover:bg-surface-hover hover:text-danger"
            onClick={() => {
              setIsOpen(false);
              onRemove(entry.id);
            }}
            role="menuitem"
            type="button"
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
            <span>Remove</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function LibraryTitleCard({
  entry,
  isPending,
  onRemove,
  onSetStatus,
  onToggleOwned,
  showKind = false,
}: {
  entry: LibraryEntryItem;
  isPending: boolean;
  onRemove: (entryId: string) => void;
  onSetStatus: (entryId: string, status: LibraryTrackingStatus | null) => void;
  onToggleOwned: (entryId: string) => void;
  showKind?: boolean;
}) {
  const href = getCatalogueTitleHref(entry.item.kind, entry.item.slug);
  const metaParts = formatCatalogueMetaParts(entry.item, { showKind });
  const releaseDisplay = !entry.isReleased
    ? (entry.item.releaseDateLabel ?? metaParts[0] ?? null)
    : (metaParts[0] ?? null);

  const statusText = [
    entry.status ? LIBRARY_STATUS_LABELS[entry.status] : null,
    entry.owned ? "Owned" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <article className="group/card min-w-0">
      <div className="relative">
        <Link
          className="block rounded-sm focus-visible:outline-none"
          href={href}
          title={entry.item.title}
        >
          <TitleArtwork
            alt={entry.item.artworkAlt?.trim() || `${entry.item.title} artwork`}
            aspectRatio="portrait"
            className="transition-opacity duration-fast group-hover/card:opacity-90 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            kind={entry.item.kind}
            src={entry.item.artworkUrl}
          />
        </Link>

        <div className="absolute top-2 right-2 z-10">
          <LibraryCardMenu
            entry={entry}
            isPending={isPending}
            onRemove={onRemove}
            onSetStatus={onSetStatus}
            onToggleOwned={onToggleOwned}
          />
        </div>
      </div>

      <div className="mt-2 min-w-0 space-y-1">
        <Link
          className="block truncate text-[13px] font-medium leading-snug text-foreground transition-colors duration-fast hover:underline sm:text-sm"
          href={href}
          title={entry.item.title}
        >
          {entry.item.title}
        </Link>

        {releaseDisplay || statusText ? (
          <p className="truncate text-[11px] leading-tight text-foreground-muted sm:text-xs">
            {[releaseDisplay, statusText].filter(Boolean).join(" · ")}
          </p>
        ) : null}

        {entry.rating ? (
          <div className="flex pt-0.5">
            <ReviewRatingBadge rating={entry.rating} />
          </div>
        ) : null}
      </div>
    </article>
  );
}

export function LibraryTitleRow({
  entry,
  isPending,
  onRemove,
  onSetStatus,
  onToggleOwned,
}: {
  entry: LibraryEntryItem;
  isPending: boolean;
  onRemove: (entryId: string) => void;
  onSetStatus: (entryId: string, status: LibraryTrackingStatus | null) => void;
  onToggleOwned: (entryId: string) => void;
}) {
  const href = getCatalogueTitleHref(entry.item.kind, entry.item.slug);
  const kindLabel = getCatalogueKindLabel(entry.item.kind);
  const releaseDisplay = !entry.isReleased
    ? (entry.item.releaseDateLabel ??
      (typeof entry.item.releaseYear === "number"
        ? String(entry.item.releaseYear)
        : null))
    : typeof entry.item.releaseYear === "number"
      ? String(entry.item.releaseYear)
      : null;

  return (
    <article className="flex items-center justify-between gap-3 py-2.5 sm:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Link className="w-10 shrink-0 rounded-sm" href={href}>
          <TitleArtwork
            alt={entry.item.artworkAlt?.trim() || `${entry.item.title} artwork`}
            aspectRatio="portrait"
            kind={entry.item.kind}
            sizes="40px"
            src={entry.item.artworkUrl}
          />
        </Link>

        <div className="min-w-0 flex-1">
          <Link
            className="block truncate text-sm font-medium text-foreground hover:underline"
            href={href}
            title={entry.item.title}
          >
            {entry.item.title}
          </Link>
          <p className="mt-0.5 truncate text-xs text-foreground-muted">
            {[kindLabel, releaseDisplay].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        {entry.status ? (
          <span className="hidden text-xs font-medium text-foreground-secondary sm:inline">
            {LIBRARY_STATUS_LABELS[entry.status]}
          </span>
        ) : null}

        {entry.owned ? (
          <span className="hidden rounded-sm border border-border-subtle px-1.5 py-0.5 text-[11px] font-medium text-foreground-secondary md:inline-flex">
            Owned
          </span>
        ) : null}

        {entry.rating ? <ReviewRatingBadge rating={entry.rating} /> : null}

        <LibraryCardMenu
          entry={entry}
          isPending={isPending}
          onRemove={onRemove}
          onSetStatus={onSetStatus}
          onToggleOwned={onToggleOwned}
          subtleOnDesktop={false}
        />
      </div>
    </article>
  );
}
