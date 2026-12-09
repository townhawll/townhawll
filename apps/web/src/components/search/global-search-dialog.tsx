"use client";

import { cn } from "@townhawll/ui";
import { ArrowRight, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { CompactTitleCardSkeleton } from "@/components/catalogue";
import {
  buildGroupedSearchResults,
  buildSearchHref,
  EMPTY_SEARCH_RESULTS,
  getAvailableSearchFilters,
  getSearchResultHref,
  parseSearchFilter,
  PRODUCTION_SUPPORTED_FILTERS,
} from "./search-helpers";
import { SearchResultRow } from "./search-result-row";
import type {
  SearchBackendStatus,
  SearchFilter,
  SearchQueryFn,
  SearchResultItem,
  SearchResultsBundle,
} from "./search-types";

export interface GlobalSearchDialogProps {
  defaultFilter?: SearchFilter | undefined;
  isOpen: boolean;
  onClose: () => void;
  onOpen: () => void;
  searchQueryFn?: SearchQueryFn | null | undefined;
  supportedFilters?: readonly SearchFilter[] | undefined;
}

export function GlobalSearchDialog({
  defaultFilter = "all",
  isOpen,
  onClose,
  onOpen,
  searchQueryFn,
  supportedFilters = PRODUCTION_SUPPORTED_FILTERS,
}: GlobalSearchDialogProps) {
  const router = useRouter();
  const pathname = usePathname();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLElement | null>>([]);

  const resolvedDefaultFilter = parseSearchFilter(
    defaultFilter,
    supportedFilters,
  );
  const [prevDefaultFilter, setPrevDefaultFilter] = useState(
    resolvedDefaultFilter,
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SearchFilter>(resolvedDefaultFilter);

  if (prevDefaultFilter !== resolvedDefaultFilter) {
    setPrevDefaultFilter(resolvedDefaultFilter);
    setFilter(resolvedDefaultFilter);
  }
  const [bundle, setBundle] =
    useState<SearchResultsBundle>(EMPTY_SEARCH_RESULTS);
  const [status, setStatus] = useState<SearchBackendStatus>("idle");
  const [activeIndex, setActiveIndex] = useState(-1);

  const availableFilters = getAvailableSearchFilters(supportedFilters);
  const trimmedQuery = query.trim();

  const groupedResults = useMemo(
    () =>
      buildGroupedSearchResults(bundle, filter, {
        perGroupLimit: filter === "all" ? 3 : 6,
      }),
    [bundle, filter],
  );

  const flatResults = useMemo(
    () => groupedResults.flatMap<SearchResultItem>((group) => [...group.items]),
    [groupedResults],
  );

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (isOpen) {
          onClose();
        } else {
          onOpen();
        }
      }
    }

    document.addEventListener("keydown", handleGlobalKeyDown);
    return () => document.removeEventListener("keydown", handleGlobalKeyDown);
  }, [isOpen, onClose, onOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && !dialog.open) {
      dialog.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  const prevPathnameRef = useRef(pathname);
  useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      if (isOpen) onClose();
    }
  }, [isOpen, onClose, pathname]);

  useEffect(() => {
    if (activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  useEffect(() => {
    if (!isOpen || !trimmedQuery || !searchQueryFn) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setStatus("loading");
      searchQueryFn(trimmedQuery, filter, controller.signal)
        .then((nextBundle) => {
          if (controller.signal.aborted) return;
          setBundle(nextBundle);
          setActiveIndex(-1);
          setStatus("ready");
        })
        .catch((error: unknown) => {
          if (
            controller.signal.aborted ||
            (error instanceof DOMException && error.name === "AbortError")
          ) {
            return;
          }
          setBundle(EMPTY_SEARCH_RESULTS);
          setActiveIndex(-1);
          setStatus("error");
        });
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filter, isOpen, searchQueryFn, trimmedQuery]);

  const effectiveStatus: SearchBackendStatus = !trimmedQuery
    ? "idle"
    : !searchQueryFn
      ? "unavailable"
      : status;

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    const totalNavigable = flatResults.length > 0 ? flatResults.length + 1 : 0;

    if (event.key === "ArrowDown" && totalNavigable > 0) {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % totalNavigable);
      return;
    }

    if (event.key === "ArrowUp" && totalNavigable > 0) {
      event.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? totalNavigable - 1 : prev - 1));
      return;
    }

    if (event.key === "Enter" && trimmedQuery) {
      event.preventDefault();
      if (activeIndex >= 0 && activeIndex < flatResults.length) {
        const selected = flatResults[activeIndex];
        const href = selected ? getSearchResultHref(selected) : null;
        if (href) {
          onClose();
          router.push(href);
          return;
        }
      }
      onClose();
      router.push(buildSearchHref(trimmedQuery, filter, resolvedDefaultFilter));
    }
  }

  function handleClear() {
    setQuery("");
    setBundle(EMPTY_SEARCH_RESULTS);
    setActiveIndex(-1);
    setStatus("idle");
    inputRef.current?.focus();
  }

  let runningFlatIndex = 0;

  return (
    <dialog
      aria-label="Search TownHawll"
      className="inset-x-0 top-0 m-0 h-dvh max-h-none w-full max-w-none border-0 bg-surface-1 p-0 text-foreground shadow-overlay backdrop:bg-black/75 sm:top-20 sm:mx-auto sm:h-fit sm:max-h-[min(80dvh,38rem)] sm:w-[min(100%-2rem,36rem)] sm:rounded-lg sm:border sm:border-border-default"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          onClose();
        }
      }}
      ref={dialogRef}
    >
      <div className="flex max-h-full flex-col sm:max-h-[min(80dvh,38rem)]">
        <div className="flex items-center gap-3 border-b border-border-subtle px-4 py-3.5 transition-colors duration-fast focus-within:border-accent">
          <Search
            aria-hidden="true"
            className="size-4 shrink-0 text-foreground-muted"
          />
          <input
            aria-autocomplete="list"
            aria-controls="quick-search-results"
            aria-label="Search TownHawll"
            className="search-command-input min-w-0 flex-1 bg-transparent text-sm leading-5 text-foreground placeholder:text-foreground-muted focus:outline-none"
            enterKeyHint="search"
            inputMode="search"
            onChange={(event) => {
              setQuery(event.target.value);
              if (!event.target.value.trim()) {
                setBundle(EMPTY_SEARCH_RESULTS);
                setActiveIndex(-1);
                setStatus("idle");
              }
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Search TownHawll..."
            ref={inputRef}
            type="text"
            value={query}
          />
          {query ? (
            <button
              aria-label="Clear search"
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-foreground-muted transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
              onClick={handleClear}
              type="button"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          ) : null}
          <button
            aria-label="Close search"
            className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-sm border border-border-default px-1.5 text-[11px] font-medium text-foreground-muted transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
            onClick={onClose}
            type="button"
          >
            Esc
          </button>
        </div>

        <div
          aria-label="Filter search results"
          className="no-scrollbar flex items-center gap-5 overflow-x-auto border-b border-border-subtle px-4"
          role="tablist"
        >
          {availableFilters.map((option) => {
            const active = filter === option.value;
            return (
              <button
                aria-selected={active}
                className={cn(
                  "relative shrink-0 cursor-pointer py-2.5 text-xs font-medium transition-colors duration-fast",
                  active
                    ? "text-foreground"
                    : "text-foreground-muted hover:text-foreground-secondary",
                )}
                key={option.value}
                onClick={() => {
                  setFilter(option.value);
                  setActiveIndex(-1);
                }}
                role="tab"
                type="button"
              >
                <span>{option.label}</span>
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        <div
          className="max-h-[calc(100dvh-9.5rem)] overflow-y-auto p-2 sm:max-h-[min(50dvh,22rem)]"
          id="quick-search-results"
          role="listbox"
        >
          {effectiveStatus === "idle" ? (
            <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
              <Search
                aria-hidden="true"
                className="size-4 text-foreground-disabled"
              />
              <p className="text-xs text-foreground-muted">
                Search titles, people, users, and collections.
              </p>
            </div>
          ) : null}

          {effectiveStatus === "unavailable" ? (
            <p className="px-3 py-6 text-center text-xs text-foreground-muted">
              Search is not connected yet.
            </p>
          ) : null}

          {effectiveStatus === "loading" ? (
            <div className="space-y-1">
              <CompactTitleCardSkeleton />
              <CompactTitleCardSkeleton />
              <CompactTitleCardSkeleton />
            </div>
          ) : null}

          {effectiveStatus === "error" ? (
            <p
              className="px-3 py-6 text-center text-xs text-danger"
              role="alert"
            >
              Unable to load search results. Please try again.
            </p>
          ) : null}

          {effectiveStatus === "ready" && flatResults.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-foreground-muted">
              No matching results found for &ldquo;{trimmedQuery}&rdquo;.
            </p>
          ) : null}

          {effectiveStatus === "ready" && groupedResults.length > 0 ? (
            <div className="space-y-3">
              {groupedResults.map((group) => (
                <div className="space-y-1" key={group.key}>
                  {filter === "all" ? (
                    <p className="px-2 pt-1 text-[11px] font-medium uppercase tracking-wider text-foreground-muted">
                      {group.label}
                    </p>
                  ) : null}

                  {group.items.map((item) => {
                    const currentIndex = runningFlatIndex++;
                    return (
                      <div
                        aria-selected={activeIndex === currentIndex}
                        key={item.id}
                        ref={(el) => {
                          optionRefs.current[currentIndex] = el;
                        }}
                        role="option"
                      >
                        <SearchResultRow
                          isSelected={activeIndex === currentIndex}
                          onNavigate={onClose}
                          result={item}
                          showTitleKind={filter !== "games"}
                        />
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {effectiveStatus === "ready" && flatResults.length > 0 ? (
          <div className="border-t border-border-subtle px-2 py-1.5">
            <Link
              aria-selected={activeIndex === flatResults.length}
              className={cn(
                "flex items-center justify-between rounded-sm px-2.5 py-2 text-xs font-medium text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground",
                activeIndex === flatResults.length &&
                  "bg-surface-hover text-foreground ring-1 ring-border-strong",
              )}
              href={buildSearchHref(
                trimmedQuery,
                filter,
                resolvedDefaultFilter,
              )}
              onClick={onClose}
              ref={(el) => {
                optionRefs.current[flatResults.length] = el;
              }}
            >
              <span>View all results for &ldquo;{trimmedQuery}&rdquo;</span>
              <ArrowRight aria-hidden="true" className="size-3.5" />
            </Link>
          </div>
        ) : null}
      </div>
    </dialog>
  );
}
