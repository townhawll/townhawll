"use client";

import type { ContentFocus } from "@townhawll/profile";
import { Button, cn } from "@townhawll/ui";
import { Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  CatalogueEmptyState,
  TitleArtwork,
  getCatalogueKindLabel,
} from "@/components/catalogue";
import {
  buildDirectoryBrowseHref,
  buildDirectoryHref,
  DIRECTORY_CONTENT_OPTIONS,
  matchesDirectoryContentFilter,
  type DirectoryContentFilter,
} from "@/lib/content-focus";
import type { BrowseFranchiseDirectoryItem } from "./browse-types";

export interface FranchisesDirectoryViewProps {
  defaultContentFilter?: DirectoryContentFilter | undefined;
  franchises: readonly BrowseFranchiseDirectoryItem[];
  initialContentFilter?: DirectoryContentFilter | undefined;
  isBackendAvailable: boolean;
  isLoading?: boolean | undefined;
  savedFocus?: ContentFocus | null | undefined;
}

export function FranchisesDirectoryView({
  defaultContentFilter = "ALL",
  franchises,
  initialContentFilter = "ALL",
  isBackendAvailable,
  isLoading = false,
  savedFocus = null,
}: FranchisesDirectoryViewProps) {
  const router = useRouter();
  const [prevInitial, setPrevInitial] = useState(initialContentFilter);
  const [searchQuery, setSearchQuery] = useState("");
  const [kindFilter, setKindFilter] =
    useState<DirectoryContentFilter>(initialContentFilter);

  if (prevInitial !== initialContentFilter) {
    setPrevInitial(initialContentFilter);
    setKindFilter(initialContentFilter);
  }

  function handleContentChange(nextFilter: DirectoryContentFilter) {
    setKindFilter(nextFilter);
    router.replace(
      buildDirectoryHref("/franchises", nextFilter, defaultContentFilter),
      { scroll: false },
    );
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredFranchises = franchises.filter((franchise) => {
    if (!matchesDirectoryContentFilter(franchise.mediaKinds, kindFilter)) {
      return false;
    }
    if (!normalizedQuery) return true;
    return (
      franchise.name.toLowerCase().includes(normalizedQuery) ||
      (franchise.slug?.toLowerCase().includes(normalizedQuery) ?? false)
    );
  });

  return (
    <div className="space-y-5">
      <header className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Franchises
          </h1>

          {isBackendAvailable ? (
            <div className="flex w-full items-center gap-2 rounded-lg border border-border-default bg-surface-1 px-3 py-1.5 transition-colors duration-fast hover:border-border-strong focus-within:border-border-strong focus-within:ring-1 focus-within:ring-foreground/20 sm:w-64">
              <Search
                aria-hidden="true"
                className="size-3.5 shrink-0 text-foreground-muted"
              />
              <input
                aria-label="Search franchises"
                className="search-command-input min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-foreground-muted focus:outline-none sm:text-sm"
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search franchises..."
                type="text"
                value={searchQuery}
              />
              {searchQuery ? (
                <button
                  aria-label="Clear franchise search"
                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted hover:text-foreground"
                  onClick={() => setSearchQuery("")}
                  type="button"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {isBackendAvailable ? (
          <div
            aria-label="Filter franchises by content type"
            className="flex flex-wrap items-center gap-1.5"
            role="group"
          >
            {DIRECTORY_CONTENT_OPTIONS.map((tab) => {
              const active = kindFilter === tab.value;
              return (
                <button
                  aria-pressed={active}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center rounded-md border px-2.5 text-xs font-medium transition-colors duration-fast",
                    active
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-border-default bg-surface-1 text-foreground-secondary hover:border-border-strong hover:text-foreground",
                  )}
                  key={tab.value}
                  onClick={() => handleContentChange(tab.value)}
                  title={tab.title}
                  type="button"
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        ) : null}
      </header>

      {!isBackendAvailable ? (
        <CatalogueEmptyState
          description="Franchises will appear here once the public catalogue read layer is connected."
          title="Franchises directory is not connected yet"
        />
      ) : isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading franchises"
          className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
        >
          {Array.from({ length: 10 }, (_, idx) => (
            <div className="space-y-2" key={idx}>
              <div className="aspect-video w-full animate-pulse rounded-md bg-surface-2 motion-reduce:animate-none" />
              <div className="h-4 w-3/4 animate-pulse rounded-sm bg-surface-2 motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      ) : filteredFranchises.length === 0 ? (
        <CatalogueEmptyState
          action={
            searchQuery || kindFilter !== "ALL" ? (
              <Button
                onClick={() => {
                  setSearchQuery("");
                  handleContentChange("ALL");
                }}
                size="sm"
                variant="secondary"
              >
                Reset search
              </Button>
            ) : null
          }
          description={
            franchises.length === 0
              ? "Franchises will appear here once linked titles are published."
              : "No franchises matched your search."
          }
          title={
            franchises.length === 0
              ? "No franchises available yet"
              : "No matching franchises"
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {filteredFranchises.map((franchise) => {
            const explicitHref = franchise.href?.trim();
            const key = franchise.slug?.trim() || franchise.id;
            const href =
              explicitHref ||
              buildDirectoryBrowseHref(
                { franchises: [key] },
                kindFilter,
                savedFocus,
              );
            const artworkAlt =
              franchise.artworkAlt?.trim() || `${franchise.name} artwork`;
            const metaParts: string[] = [];

            if (typeof franchise.titleCount === "number") {
              metaParts.push(
                franchise.titleCount === 1
                  ? "1 title"
                  : `${franchise.titleCount} titles`,
              );
            }

            if (franchise.mediaKinds && franchise.mediaKinds.length > 0) {
              metaParts.push(
                franchise.mediaKinds
                  .map((kind) => getCatalogueKindLabel(kind))
                  .join(" · "),
              );
            }

            return (
              <article className="min-w-0" key={franchise.id}>
                <Link
                  className="group block rounded-md focus-visible:outline-none"
                  href={href}
                  title={franchise.name}
                >
                  <TitleArtwork
                    alt={artworkAlt}
                    aspectRatio="landscape"
                    className="rounded-md transition-opacity duration-fast group-hover:opacity-90 group-focus-visible:ring-2 group-focus-visible:ring-accent group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background"
                    kind={franchise.mediaKinds?.[0]}
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 270px"
                    src={franchise.artworkUrl}
                  />

                  <div className="mt-2 min-w-0 space-y-0.5">
                    <h2 className="line-clamp-2 text-sm font-semibold leading-snug break-words text-foreground transition-colors duration-fast group-hover:text-accent">
                      {franchise.name}
                    </h2>

                    {metaParts.length > 0 ? (
                      <p className="truncate text-xs text-foreground-muted">
                        {metaParts.join(" · ")}
                      </p>
                    ) : null}
                  </div>
                </Link>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
