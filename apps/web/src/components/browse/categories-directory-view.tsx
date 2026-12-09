"use client";

import type { ContentFocus } from "@townhawll/profile";
import { Button, cn } from "@townhawll/ui";
import { Search, X } from "lucide-react";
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
import {
  encodeCategoryFilterValue,
  getKeywordTypeLabel,
  groupCategoriesAlphabetically,
} from "./browse-helpers";
import type {
  BrowseCategoryDirectoryItem,
  BrowseKeywordType,
} from "./browse-types";

const ALPHABET_KEYS = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")] as const;

const TAXONOMY_TABS: ReadonlyArray<{
  label: string;
  value: "ALL" | BrowseKeywordType;
}> = [
  { label: "All", value: "ALL" },
  { label: "Themes", value: "THEME" },
  { label: "Tags", value: "TAG" },
  { label: "Keywords", value: "KEYWORD" },
];

export interface CategoriesDirectoryViewProps {
  categories: readonly BrowseCategoryDirectoryItem[];
  defaultContentFilter?: DirectoryContentFilter | undefined;
  initialContentFilter?: DirectoryContentFilter | undefined;
  isBackendAvailable: boolean;
  isLoading?: boolean | undefined;
  savedFocus?: ContentFocus | null | undefined;
}

export function CategoriesDirectoryView({
  categories,
  defaultContentFilter = "ALL",
  initialContentFilter = "ALL",
  isBackendAvailable,
  isLoading = false,
  savedFocus = null,
}: CategoriesDirectoryViewProps) {
  const router = useRouter();
  const [prevInitial, setPrevInitial] = useState(initialContentFilter);
  const [searchQuery, setSearchQuery] = useState("");
  const [kindFilter, setKindFilter] =
    useState<DirectoryContentFilter>(initialContentFilter);
  const [taxonomyFilter, setTaxonomyFilter] = useState<
    "ALL" | BrowseKeywordType
  >("ALL");

  if (prevInitial !== initialContentFilter) {
    setPrevInitial(initialContentFilter);
    setKindFilter(initialContentFilter);
  }

  function handleContentChange(nextFilter: DirectoryContentFilter) {
    setKindFilter(nextFilter);
    router.replace(
      buildDirectoryHref(
        "/browse/categories",
        nextFilter,
        defaultContentFilter,
      ),
      { scroll: false },
    );
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredCategories = categories.filter((category) => {
    if (!matchesDirectoryContentFilter(category.supportedKinds, kindFilter)) {
      return false;
    }

    if (taxonomyFilter !== "ALL" && category.keywordType !== taxonomyFilter) {
      return false;
    }

    if (normalizedQuery) {
      const matchesPrimary =
        category.name.toLowerCase().includes(normalizedQuery) ||
        category.slug.toLowerCase().includes(normalizedQuery);
      const matchesAlias =
        category.aliases?.some((alias) =>
          alias.toLowerCase().includes(normalizedQuery),
        ) ?? false;
      return matchesPrimary || matchesAlias;
    }

    return true;
  });

  // Identify duplicate names across different KeywordType classifications so tiles stay clean unless disambiguation is helpful.
  const nameCounts = new Map<string, number>();
  for (const item of filteredCategories) {
    const key = item.name.trim().toLowerCase();
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }

  const groups = groupCategoriesAlphabetically(filteredCategories);
  const availableLetters = new Set(groups.map((g) => g.letter));

  return (
    <div className="space-y-5">
      <header className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Categories
          </h1>

          {isBackendAvailable ? (
            <div className="flex w-full items-center gap-2 rounded-lg border border-border-default bg-surface-1 px-3 py-1.5 transition-colors duration-fast hover:border-border-strong focus-within:border-border-strong focus-within:ring-1 focus-within:ring-foreground/20 sm:w-64">
              <Search
                aria-hidden="true"
                className="size-3.5 shrink-0 text-foreground-muted"
              />
              <input
                aria-label="Search categories"
                className="search-command-input min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-foreground-muted focus:outline-none sm:text-sm"
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search categories..."
                type="text"
                value={searchQuery}
              />
              {searchQuery ? (
                <button
                  aria-label="Clear category search"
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
      </header>

      {!isBackendAvailable ? (
        <CatalogueEmptyState
          description="Categories will appear here once the public catalogue read layer is connected."
          title="Categories directory is not connected yet"
        />
      ) : (
        <div className="space-y-4">
          {/* Compact type & classification filters + A-Z quick navigation */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                aria-label="Filter categories by content type"
                className="flex flex-wrap items-center gap-1"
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

              <div
                aria-label="Filter by classification"
                className="flex flex-wrap items-center gap-1"
                role="group"
              >
                {TAXONOMY_TABS.map((tab) => {
                  const active = taxonomyFilter === tab.value;
                  return (
                    <button
                      aria-pressed={active}
                      className={cn(
                        "inline-flex h-7 cursor-pointer items-center rounded-md border px-2.5 text-xs transition-colors duration-fast",
                        active
                          ? "border-border-strong bg-surface-3 font-medium text-foreground"
                          : "border-border-subtle bg-transparent text-foreground-muted hover:border-border-default hover:text-foreground-secondary",
                      )}
                      key={tab.value}
                      onClick={() => setTaxonomyFilter(tab.value)}
                      type="button"
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {!isLoading && groups.length > 0 ? (
              <nav
                aria-label="Alphabetical category jump"
                className="no-scrollbar flex items-center gap-0.5 overflow-x-auto"
              >
                {ALPHABET_KEYS.map((letter) => {
                  const enabled = availableLetters.has(letter);
                  return enabled ? (
                    <a
                      className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[11px] font-medium text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      href={`#category-letter-${letter === "#" ? "num" : letter}`}
                      key={letter}
                    >
                      {letter}
                    </a>
                  ) : (
                    <span
                      aria-hidden="true"
                      className="inline-flex size-6 shrink-0 items-center justify-center text-[11px] text-foreground-disabled"
                      key={letter}
                    >
                      {letter}
                    </span>
                  );
                })}
              </nav>
            ) : null}
          </div>

          {isLoading ? (
            <div
              aria-busy="true"
              aria-label="Loading categories"
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4"
            >
              {Array.from({ length: 12 }, (_, idx) => (
                <div
                  className="h-12 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none"
                  key={idx}
                />
              ))}
            </div>
          ) : groups.length === 0 ? (
            <CatalogueEmptyState
              action={
                searchQuery ||
                kindFilter !== "ALL" ||
                taxonomyFilter !== "ALL" ? (
                  <Button
                    onClick={() => {
                      setSearchQuery("");
                      handleContentChange("ALL");
                      setTaxonomyFilter("ALL");
                    }}
                    size="sm"
                    variant="secondary"
                  >
                    Reset search
                  </Button>
                ) : null
              }
              description={
                categories.length === 0
                  ? "Categories will appear here once titles with themes, tags, or keywords are published."
                  : "No categories matched your search or classification filter."
              }
              title={
                categories.length === 0
                  ? "No categories available yet"
                  : "No matching categories"
              }
            />
          ) : (
            <div className="divide-y divide-border-subtle border-t border-border-subtle">
              {groups.map((group) => (
                <section
                  aria-labelledby={`category-letter-${group.letter === "#" ? "num" : group.letter}`}
                  className="flex flex-col gap-3 py-5 sm:flex-row sm:items-start sm:gap-6"
                  key={group.letter}
                >
                  <h2
                    className="w-12 shrink-0 scroll-mt-24 text-3xl font-bold leading-none tracking-tight text-foreground-secondary select-none sm:w-14 sm:text-4xl"
                    id={`category-letter-${group.letter === "#" ? "num" : group.letter}`}
                  >
                    {group.letter}
                  </h2>

                  <div className="grid min-w-0 flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                    {group.items.map((category) => {
                      const encoded = encodeCategoryFilterValue(
                        category.keywordType,
                        category.slug,
                      );
                      const href = buildDirectoryBrowseHref(
                        { categories: [encoded] },
                        kindFilter,
                        savedFocus,
                      );
                      const hasDuplicateName =
                        (nameCounts.get(category.name.trim().toLowerCase()) ??
                          0) > 1;

                      return (
                        <Link
                          className="group flex min-w-0 items-center justify-between gap-2 rounded-lg bg-surface-2 px-4 py-3 text-sm font-medium text-foreground transition-colors duration-fast hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                          href={href}
                          key={category.id}
                          title={`${category.name} (${getKeywordTypeLabel(category.keywordType)})`}
                        >
                          <span className="line-clamp-2 min-w-0 leading-snug break-words group-hover:text-accent">
                            {category.name}
                          </span>
                          {hasDuplicateName ? (
                            <span className="shrink-0 rounded bg-surface-3 px-1.5 py-0.5 text-[10px] font-normal text-foreground-muted">
                              {getKeywordTypeLabel(category.keywordType)}
                            </span>
                          ) : null}
                        </Link>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
