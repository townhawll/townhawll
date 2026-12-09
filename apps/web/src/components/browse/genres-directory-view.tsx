"use client";

import type { ContentFocus } from "@townhawll/profile";
import { Button, cn } from "@townhawll/ui";
import {
  Brain,
  Clapperboard,
  Compass,
  Cpu,
  Ghost,
  Heart,
  Laugh,
  Orbit,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Sword,
  Tag,
  Video,
  Wand2,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { CatalogueEmptyState } from "@/components/catalogue";
import {
  buildDirectoryBrowseHref,
  buildDirectoryHref,
  DIRECTORY_CONTENT_OPTIONS,
  matchesDirectoryContentFilter,
  type DirectoryContentFilter,
} from "@/lib/content-focus";
import type { BrowseGenreDirectoryItem } from "./browse-types";

const GENRE_ICON_MAP: Record<string, LucideIcon> = {
  action: Sword,
  adventure: Compass,
  animation: Sparkles,
  comedy: Laugh,
  crime: ShieldAlert,
  documentary: Video,
  drama: Clapperboard,
  fantasy: Wand2,
  horror: Ghost,
  indie: Sparkles,
  mystery: Search,
  romance: Heart,
  rpg: Shield,
  "sci-fi": Orbit,
  "science-fiction": Orbit,
  simulation: Cpu,
  strategy: Brain,
  thriller: Zap,
};

// Isolated solid muted genre surfaces preserve TownHawll's dark theme without copying gradients.
const GENRE_SURFACE_CLASSES: Record<string, string> = {
  action:
    "border-[#3c2123]/70 bg-[#190e0f] hover:border-[#593033] hover:bg-[#211214]",
  adventure:
    "border-[#3a2c1c]/70 bg-[#17120c] hover:border-[#554028] hover:bg-[#1f1810]",
  animation:
    "border-[#2a2f40]/70 bg-[#11131a] hover:border-[#3e465f] hover:bg-[#171a23]",
  comedy:
    "border-[#3a321a]/70 bg-[#17140b] hover:border-[#554926] hover:bg-[#1f1b0f]",
  crime:
    "border-[#36252b]/70 bg-[#150f12] hover:border-[#4e363f] hover:bg-[#1c1418]",
  documentary:
    "border-[#29322c]/70 bg-[#101411] hover:border-[#3c4940] hover:bg-[#161c18]",
  drama:
    "border-[#332823]/70 bg-[#15110f] hover:border-[#4a3a33] hover:bg-[#1d1714]",
  fantasy:
    "border-[#32243b]/70 bg-[#140f18] hover:border-[#493556] hover:bg-[#1b1421]",
  horror:
    "border-border-default bg-[#101012] hover:border-border-strong hover:bg-[#17171a]",
  mystery:
    "border-[#2d2240]/70 bg-[#120e1a] hover:border-[#43325e] hover:bg-[#181324]",
  romance:
    "border-[#3b1f2d]/70 bg-[#190d13] hover:border-[#562d42] hover:bg-[#211119]",
  rpg: "border-[#36291d]/70 bg-[#16100b] hover:border-[#4e3b2a] hover:bg-[#1e160f]",
  "sci-fi":
    "border-[#1d393c]/70 bg-[#0c1719] hover:border-[#2b5257] hover:bg-[#112022]",
  "science-fiction":
    "border-[#1d393c]/70 bg-[#0c1719] hover:border-[#2b5257] hover:bg-[#112022]",
  strategy:
    "border-[#21332a]/70 bg-[#0e1512] hover:border-[#304a3e] hover:bg-[#141e19]",
  thriller:
    "border-[#1d2f42]/70 bg-[#0d141c] hover:border-[#2b4561] hover:bg-[#121c27]",
};

function getGenreIcon(slug: string): LucideIcon {
  return GENRE_ICON_MAP[slug.trim().toLowerCase()] ?? Tag;
}

function getGenreSurfaceClass(slug: string): string {
  return (
    GENRE_SURFACE_CLASSES[slug.trim().toLowerCase()] ??
    "border-border-subtle bg-surface-1 hover:border-border-strong hover:bg-surface-2"
  );
}

export interface GenresDirectoryViewProps {
  defaultContentFilter?: DirectoryContentFilter | undefined;
  genres: readonly BrowseGenreDirectoryItem[];
  initialContentFilter?: DirectoryContentFilter | undefined;
  isBackendAvailable: boolean;
  isLoading?: boolean | undefined;
  savedFocus?: ContentFocus | null | undefined;
}

export function GenresDirectoryView({
  defaultContentFilter = "ALL",
  genres,
  initialContentFilter = "ALL",
  isBackendAvailable,
  isLoading = false,
  savedFocus = null,
}: GenresDirectoryViewProps) {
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
      buildDirectoryHref("/browse/genres", nextFilter, defaultContentFilter),
      { scroll: false },
    );
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredGenres = genres.filter((genre) => {
    if (!matchesDirectoryContentFilter(genre.supportedKinds, kindFilter)) {
      return false;
    }

    if (normalizedQuery) {
      return (
        genre.name.toLowerCase().includes(normalizedQuery) ||
        genre.slug.toLowerCase().includes(normalizedQuery)
      );
    }

    return true;
  });

  return (
    <div className="space-y-5">
      <header className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Genres
          </h1>

          {isBackendAvailable ? (
            <div className="flex w-full items-center gap-2 rounded-lg border border-border-default bg-surface-1 px-3 py-1.5 transition-colors duration-fast hover:border-border-strong focus-within:border-border-strong focus-within:ring-1 focus-within:ring-foreground/20 sm:w-64">
              <Search
                aria-hidden="true"
                className="size-3.5 shrink-0 text-foreground-muted"
              />
              <input
                aria-label="Search genres"
                className="search-command-input min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-foreground-muted focus:outline-none sm:text-sm"
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search genres..."
                type="text"
                value={searchQuery}
              />
              {searchQuery ? (
                <button
                  aria-label="Clear genre search"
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
            aria-label="Filter genres by content type"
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
          description="Genres will appear here once the public catalogue read layer is connected."
          title="Genres directory is not connected yet"
        />
      ) : isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading genres"
          className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
        >
          {Array.from({ length: 10 }, (_, idx) => (
            <div
              className="h-36 animate-pulse rounded-xl bg-surface-1 motion-reduce:animate-none"
              key={idx}
            />
          ))}
        </div>
      ) : filteredGenres.length === 0 ? (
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
            genres.length === 0
              ? "Genres will appear here once titles with assigned genres are published."
              : "No genres matched your current filter."
          }
          title={
            genres.length === 0
              ? "No genres available yet"
              : "No matching genres"
          }
        />
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {filteredGenres.map((genre) => {
            const Icon = getGenreIcon(genre.slug);
            const surfaceClass = getGenreSurfaceClass(genre.slug);
            const href = buildDirectoryBrowseHref(
              { genres: [genre.slug] },
              kindFilter,
              savedFocus,
            );

            return (
              <Link
                className={cn(
                  "group relative flex min-h-[128px] flex-col justify-start overflow-hidden rounded-xl border p-5 transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:min-h-[144px]",
                  surfaceClass,
                )}
                href={href}
                key={genre.id}
              >
                <h2 className="relative z-10 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                  {genre.name}
                </h2>

                <Icon
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-2 -bottom-2 size-20 text-white/[0.06] transition-colors duration-fast group-hover:text-white/[0.11]"
                  strokeWidth={1.5}
                />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
