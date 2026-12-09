"use client";

import { Badge, Checkbox, cn } from "@townhawll/ui";
import { ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import {
  BROWSE_SORT_LABELS,
  BROWSE_TYPE_OPTIONS,
  countActiveBrowseFilters,
  getBrowseFilterApplicability,
} from "./browse-helpers";
import type {
  BrowseFacetGroupOptions,
  BrowseFilterOption,
  BrowseFilterState,
  BrowseRuntimeBucket,
  BrowseSortOption,
} from "./browse-types";

interface FilterSectionProps {
  activeCount?: number | undefined;
  children: ReactNode;
  collapsible?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  title: string;
}

function FilterSection({
  activeCount = 0,
  children,
  collapsible = false,
  defaultOpen = true,
  title,
}: FilterSectionProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const panelId = useId();

  return (
    <section className="border-t border-border-subtle pt-3.5 first:border-t-0 first:pt-0">
      {collapsible ? (
        <button
          aria-controls={panelId}
          aria-expanded={isOpen}
          className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-[11px] font-semibold tracking-wider text-foreground-muted uppercase transition-colors duration-fast hover:text-foreground-secondary"
          onClick={() => setIsOpen((prev) => !prev)}
          type="button"
        >
          <span className="flex items-center gap-1.5">
            <span>{title}</span>
            {activeCount > 0 ? (
              <span className="inline-flex min-w-4 items-center justify-center rounded bg-surface-3 px-1.5 py-0.5 text-[10px] font-semibold tracking-normal text-foreground normal-case">
                {activeCount}
              </span>
            ) : null}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0 text-foreground-muted transition-transform duration-fast",
              isOpen && "rotate-180",
            )}
          />
        </button>
      ) : (
        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold tracking-wider text-foreground-muted uppercase">
          <span className="flex items-center gap-1.5">
            <span>{title}</span>
            {activeCount > 0 ? (
              <span className="inline-flex min-w-4 items-center justify-center rounded bg-surface-3 px-1.5 py-0.5 text-[10px] font-semibold tracking-normal text-foreground normal-case">
                {activeCount}
              </span>
            ) : null}
          </span>
        </div>
      )}

      {!collapsible || isOpen ? (
        <div className="mt-2.5" id={panelId}>
          {children}
        </div>
      ) : null}
    </section>
  );
}

function FilterChipGroup({
  onToggle,
  options,
  selectedValues,
}: {
  onToggle: (value: string) => void;
  options: readonly BrowseFilterOption[];
  selectedValues: readonly string[];
}) {
  if (options.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((option) => {
        const selected = selectedValues.includes(option.value);
        return (
          <button
            aria-pressed={selected}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors duration-fast",
              selected
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border-default bg-surface-2/80 text-foreground-secondary hover:border-border-strong hover:text-foreground",
            )}
            key={option.value}
            onClick={() => onToggle(option.value)}
            type="button"
          >
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function FilterSelectorList({
  emptyMessage = "No matches found.",
  label,
  onToggle,
  options,
  searchPlaceholder = "Filter options...",
  selectedValues,
}: {
  emptyMessage?: string | undefined;
  label: string;
  onToggle: (value: string) => void;
  options: readonly BrowseFilterOption[];
  searchPlaceholder?: string | undefined;
  selectedValues: readonly string[];
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const baseId = useId();
  const normalizedSearch = searchTerm.trim().toLowerCase();

  if (options.length === 0) return null;

  // Avoid an awkward nested scrolling box for short lists.
  if (options.length <= 10) {
    return (
      <FilterChipGroup
        onToggle={onToggle}
        options={options}
        selectedValues={selectedValues}
      />
    );
  }

  const visibleOptions = normalizedSearch
    ? options.filter(
        (option) =>
          option.label.toLowerCase().includes(normalizedSearch) ||
          option.value.toLowerCase().includes(normalizedSearch) ||
          (option.hint?.toLowerCase().includes(normalizedSearch) ?? false),
      )
    : options;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 rounded-md border border-border-default bg-surface-2 px-2.5 py-1.5 transition-colors duration-fast focus-within:border-accent">
        <Search
          aria-hidden="true"
          className="size-3.5 shrink-0 text-foreground-muted"
        />
        <input
          aria-label={`Search ${label}`}
          className="search-command-input min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-foreground-muted focus:outline-none"
          onChange={(event) => setSearchTerm(event.target.value)}
          placeholder={searchPlaceholder}
          type="text"
          value={searchTerm}
        />
        {searchTerm ? (
          <button
            aria-label={`Clear ${label} filter`}
            className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted hover:text-foreground"
            onClick={() => setSearchTerm("")}
            type="button"
          >
            <X aria-hidden="true" className="size-3" />
          </button>
        ) : null}
      </div>

      {visibleOptions.length === 0 ? (
        <p className="py-1 text-xs text-foreground-muted">{emptyMessage}</p>
      ) : (
        <div className="dark-scrollbar max-h-44 space-y-1.5 overflow-y-auto pr-1">
          {visibleOptions.map((option) => {
            const checkboxId = `${baseId}-${option.value}`;
            const checked = selectedValues.includes(option.value);

            return (
              <div className="flex items-start gap-2 py-0.5" key={option.value}>
                <Checkbox
                  checked={checked}
                  className="mt-0.5"
                  id={checkboxId}
                  onCheckedChange={() => onToggle(option.value)}
                />
                <label
                  className={cn(
                    "min-w-0 flex-1 cursor-pointer text-xs leading-snug break-words select-none transition-colors duration-fast",
                    checked
                      ? "font-medium text-foreground"
                      : "text-foreground-secondary hover:text-foreground",
                  )}
                  htmlFor={checkboxId}
                >
                  <span>{option.label}</span>
                  {option.hint ? (
                    <span className="ml-1.5 text-[10px] text-foreground-muted">
                      ({option.hint})
                    </span>
                  ) : null}
                </label>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function toggleFacetValue(
  list: readonly string[],
  value: string,
  multiSelect: boolean,
): string[] {
  if (!multiSelect) {
    return list.includes(value) ? [] : [value];
  }
  return list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value];
}

function toggleValue(list: readonly string[], value: string): string[] {
  return list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value];
}

export interface BrowseFilterPanelProps {
  facets: BrowseFacetGroupOptions;
  onChange: (nextFilters: BrowseFilterState) => void;
  onReset: () => void;
  showHeader?: boolean | undefined;
  state: BrowseFilterState;
}

export function BrowseFilterPanel({
  facets,
  onChange,
  onReset,
  showHeader = true,
  state,
}: BrowseFilterPanelProps) {
  const activeCount = countActiveBrowseFilters(state);
  const applicability = getBrowseFilterApplicability(state.types);
  const allowMultiSelect = facets.multiSelect !== false;
  const showYearRange = facets.supportsYearRange !== false;
  const showSingleYear = facets.supportsSingleYear === true;
  const sortSelectId = useId();
  const animeCheckboxId = useId();
  const singleYearId = useId();
  const yearFromId = useId();
  const yearToId = useId();

  function update(patch: Partial<BrowseFilterState>) {
    onChange({
      ...state,
      ...patch,
      page: 1,
    });
  }

  return (
    <div className="flex flex-col space-y-3.5">
      {showHeader ? (
        <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal
              aria-hidden="true"
              className="size-4 text-foreground-secondary"
            />
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              Filters
            </h2>
            {activeCount > 0 ? (
              <Badge variant="neutral">{activeCount}</Badge>
            ) : null}
          </div>

          {activeCount > 0 ? (
            <button
              className="inline-flex cursor-pointer items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium text-foreground-muted transition-colors duration-fast hover:text-foreground"
              onClick={onReset}
              type="button"
            >
              <X aria-hidden="true" className="size-3" />
              <span>Clear</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Sort By inside Filter Panel */}
      <FilterSection defaultOpen title="Sort by">
        <div className="relative">
          <select
            aria-label="Sort titles"
            className="h-9 w-full cursor-pointer appearance-none rounded-md border border-border-default bg-surface-2 pr-8 pl-3 text-xs font-medium text-foreground transition-colors duration-fast hover:border-border-strong focus:border-accent focus:outline-none"
            id={sortSelectId}
            onChange={(event) =>
              update({ sort: event.target.value as BrowseSortOption })
            }
            value={state.sort}
          >
            {facets.supportedSorts.map((sortKey) => (
              <option
                className="bg-surface-2 text-foreground"
                key={sortKey}
                value={sortKey}
              >
                {BROWSE_SORT_LABELS[sortKey]}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-foreground-muted"
          />
        </div>
      </FilterSection>

      {/* Content Type */}
      <FilterSection activeCount={state.types.length} title="Content type">
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {BROWSE_TYPE_OPTIONS.map((typeOpt) => {
              const selected = state.types.includes(typeOpt.value);
              return (
                <button
                  aria-pressed={selected}
                  className={cn(
                    "inline-flex cursor-pointer items-center rounded-md border px-2.5 py-1 text-xs font-medium transition-colors duration-fast",
                    selected
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-border-default bg-surface-2/80 text-foreground-secondary hover:border-border-strong hover:text-foreground",
                  )}
                  key={typeOpt.value}
                  onClick={() => {
                    const nextTypes = allowMultiSelect
                      ? state.types.includes(typeOpt.value)
                        ? state.types.filter((t) => t !== typeOpt.value)
                        : [...state.types, typeOpt.value]
                      : state.types.length === 1 &&
                          state.types[0] === typeOpt.value
                        ? []
                        : [typeOpt.value];
                    update({ types: nextTypes });
                  }}
                  type="button"
                >
                  {typeOpt.label}
                </button>
              );
            })}
          </div>

          {applicability.scope === "all" || applicability.scope === "mixed" ? (
            <p className="text-[11px] leading-4 text-foreground-muted">
              {applicability.scope === "mixed"
                ? "Select Games or Movies/Shows alone for format-specific filters."
                : "Choose Games or Movies/Shows to unlock format-specific filters."}
            </p>
          ) : null}
        </div>
      </FilterSection>

      {/* Genres */}
      {facets.genres.length > 0 ? (
        <FilterSection activeCount={state.genres.length} title="Genres">
          <FilterSelectorList
            label="Genres"
            onToggle={(val) =>
              update({
                genres: toggleFacetValue(state.genres, val, allowMultiSelect),
              })
            }
            options={facets.genres}
            searchPlaceholder="Search genres..."
            selectedValues={state.genres}
          />
        </FilterSection>
      ) : null}

      {/* Categories / Themes / Tags / Keywords */}
      {facets.categories.length > 0 ? (
        <FilterSection
          activeCount={state.categories.length}
          collapsible
          defaultOpen={state.categories.length > 0}
          title="Categories"
        >
          <FilterSelectorList
            label="Categories"
            onToggle={(val) =>
              update({
                categories: toggleFacetValue(
                  state.categories,
                  val,
                  allowMultiSelect,
                ),
              })
            }
            options={facets.categories}
            searchPlaceholder="Search categories..."
            selectedValues={state.categories}
          />
        </FilterSection>
      ) : null}

      {/* Release Year */}
      {showSingleYear ? (
        <FilterSection
          activeCount={state.year !== null ? 1 : 0}
          title="Release year"
        >
          <div>
            <label className="sr-only" htmlFor={singleYearId}>
              Release year
            </label>
            <input
              className="h-8 w-full rounded-md border border-border-default bg-surface-2 px-2.5 text-xs text-foreground placeholder:text-foreground-disabled focus:border-accent focus:outline-none"
              id={singleYearId}
              inputMode="numeric"
              max={2100}
              min={1888}
              onChange={(event) => {
                const raw = event.target.value.trim();
                if (!raw) {
                  update({ year: null });
                  return;
                }
                const parsed = Number.parseInt(raw, 10);
                if (
                  Number.isInteger(parsed) &&
                  parsed >= 1888 &&
                  parsed <= 2100
                ) {
                  update({ year: parsed });
                }
              }}
              placeholder="e.g. 2024"
              type="number"
              value={state.year ?? ""}
            />
          </div>
        </FilterSection>
      ) : null}

      {/* Decade & Year Range */}
      {showYearRange ? (
        <FilterSection
          activeCount={
            state.decades.length +
            (state.yearFrom !== null || state.yearTo !== null ? 1 : 0)
          }
          title="Decade"
        >
          <div className="space-y-2.5">
            {facets.decades.length > 0 ? (
              <FilterChipGroup
                onToggle={(val) =>
                  update({ decades: toggleValue(state.decades, val) })
                }
                options={facets.decades}
                selectedValues={state.decades}
              />
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="sr-only" htmlFor={yearFromId}>
                  From year
                </label>
                <input
                  className="h-8 w-full rounded-md border border-border-default bg-surface-2 px-2.5 text-xs text-foreground placeholder:text-foreground-disabled focus:border-accent focus:outline-none"
                  id={yearFromId}
                  inputMode="numeric"
                  max={2100}
                  min={1900}
                  onChange={(event) => {
                    const parsed = Number.parseInt(event.target.value, 10);
                    update({
                      yearFrom:
                        Number.isInteger(parsed) && parsed >= 1900
                          ? parsed
                          : null,
                    });
                  }}
                  placeholder="From year"
                  type="number"
                  value={state.yearFrom ?? ""}
                />
              </div>

              <div>
                <label className="sr-only" htmlFor={yearToId}>
                  To year
                </label>
                <input
                  className="h-8 w-full rounded-md border border-border-default bg-surface-2 px-2.5 text-xs text-foreground placeholder:text-foreground-disabled focus:border-accent focus:outline-none"
                  id={yearToId}
                  inputMode="numeric"
                  max={2100}
                  min={1900}
                  onChange={(event) => {
                    const parsed = Number.parseInt(event.target.value, 10);
                    update({
                      yearTo:
                        Number.isInteger(parsed) && parsed >= 1900
                          ? parsed
                          : null,
                    });
                  }}
                  placeholder="To year"
                  type="number"
                  value={state.yearTo ?? ""}
                />
              </div>
            </div>
          </div>
        </FilterSection>
      ) : null}

      {/* Release Status */}
      {facets.releaseStatuses.length > 0 ? (
        <FilterSection
          activeCount={state.statuses.length}
          collapsible
          defaultOpen={state.statuses.length > 0}
          title="Release status"
        >
          <FilterChipGroup
            onToggle={(val) =>
              update({ statuses: toggleValue(state.statuses, val) })
            }
            options={facets.releaseStatuses}
            selectedValues={state.statuses}
          />
        </FilterSection>
      ) : null}

      {/* Age Rating (system-qualified) */}
      {facets.ageRatings.length > 0 ? (
        <FilterSection
          activeCount={state.ageRatings.length}
          collapsible
          defaultOpen={state.ageRatings.length > 0}
          title="Age rating"
        >
          <FilterChipGroup
            onToggle={(val) =>
              update({
                ageRatings: toggleFacetValue(
                  state.ageRatings,
                  val,
                  allowMultiSelect,
                ),
              })
            }
            options={facets.ageRatings}
            selectedValues={state.ageRatings}
          />
        </FilterSection>
      ) : null}

      {/* Franchise */}
      {facets.franchises.length > 0 ? (
        <FilterSection
          activeCount={state.franchises.length}
          collapsible
          defaultOpen={state.franchises.length > 0}
          title="Franchise"
        >
          <FilterSelectorList
            label="Franchises"
            onToggle={(val) =>
              update({
                franchises: toggleFacetValue(
                  state.franchises,
                  val,
                  allowMultiSelect,
                ),
              })
            }
            options={facets.franchises}
            searchPlaceholder="Search franchises..."
            selectedValues={state.franchises}
          />
        </FilterSection>
      ) : null}

      {/* Game-Specific Sections */}
      {applicability.showGameFilters ? (
        <>
          {facets.platforms.length > 0 ? (
            <FilterSection
              activeCount={state.platforms.length}
              title="Platforms"
            >
              <FilterSelectorList
                label="Platforms"
                onToggle={(val) =>
                  update({ platforms: toggleValue(state.platforms, val) })
                }
                options={facets.platforms}
                searchPlaceholder="Search platforms..."
                selectedValues={state.platforms}
              />
            </FilterSection>
          ) : null}

          {facets.gameModes.length > 0 ? (
            <FilterSection
              activeCount={state.gameModes.length}
              title="Game modes"
            >
              <FilterChipGroup
                onToggle={(val) =>
                  update({ gameModes: toggleValue(state.gameModes, val) })
                }
                options={facets.gameModes}
                selectedValues={state.gameModes}
              />
            </FilterSection>
          ) : null}

          {facets.gameTypes.length > 0 ? (
            <FilterSection
              activeCount={state.gameTypes.length}
              collapsible
              defaultOpen={state.gameTypes.length > 0}
              title="Release type"
            >
              <FilterChipGroup
                onToggle={(val) =>
                  update({ gameTypes: toggleValue(state.gameTypes, val) })
                }
                options={facets.gameTypes}
                selectedValues={state.gameTypes}
              />
            </FilterSection>
          ) : null}

          {facets.developers.length > 0 ? (
            <FilterSection
              activeCount={state.developers.length}
              collapsible
              defaultOpen={state.developers.length > 0}
              title="Developers"
            >
              <FilterSelectorList
                label="Developers"
                onToggle={(val) =>
                  update({ developers: toggleValue(state.developers, val) })
                }
                options={facets.developers}
                searchPlaceholder="Search developers..."
                selectedValues={state.developers}
              />
            </FilterSection>
          ) : null}

          {facets.publishers.length > 0 ? (
            <FilterSection
              activeCount={state.publishers.length}
              collapsible
              defaultOpen={state.publishers.length > 0}
              title="Publishers"
            >
              <FilterSelectorList
                label="Publishers"
                onToggle={(val) =>
                  update({ publishers: toggleValue(state.publishers, val) })
                }
                options={facets.publishers}
                searchPlaceholder="Search publishers..."
                selectedValues={state.publishers}
              />
            </FilterSection>
          ) : null}
        </>
      ) : null}

      {/* Movie / Show-Specific Sections */}
      {applicability.showScreenFilters ? (
        <>
          {facets.supportsAnimeFilter ? (
            <FilterSection activeCount={state.animeOnly ? 1 : 0} title="Anime">
              <div className="flex items-center gap-2 py-0.5">
                <Checkbox
                  checked={state.animeOnly}
                  id={animeCheckboxId}
                  onCheckedChange={(checked) =>
                    update({ animeOnly: checked === true })
                  }
                />
                <label
                  className="cursor-pointer text-xs text-foreground-secondary select-none hover:text-foreground"
                  htmlFor={animeCheckboxId}
                >
                  Anime only
                </label>
              </div>
            </FilterSection>
          ) : null}

          {applicability.showMovieRuntimeFilter &&
          facets.runtimeBuckets.length > 0 ? (
            <FilterSection
              activeCount={state.runtimeBucket ? 1 : 0}
              title="Duration"
            >
              <FilterChipGroup
                onToggle={(val) => {
                  const nextRuntime = val as BrowseRuntimeBucket;
                  update({
                    runtimeBucket:
                      state.runtimeBucket === nextRuntime ? null : nextRuntime,
                  });
                }}
                options={facets.runtimeBuckets}
                selectedValues={
                  state.runtimeBucket ? [state.runtimeBucket] : []
                }
              />
            </FilterSection>
          ) : null}

          {applicability.showSeriesStatusFilter &&
          facets.seriesStatuses.length > 0 ? (
            <FilterSection
              activeCount={state.seriesStatuses.length}
              title="Series status"
            >
              <FilterChipGroup
                onToggle={(val) =>
                  update({
                    seriesStatuses: toggleValue(state.seriesStatuses, val),
                  })
                }
                options={facets.seriesStatuses}
                selectedValues={state.seriesStatuses}
              />
            </FilterSection>
          ) : null}

          {facets.watchProviders.length > 0 ? (
            <FilterSection
              activeCount={state.watchProviders.length}
              title="Streaming"
            >
              <FilterSelectorList
                label="Streaming providers"
                onToggle={(val) =>
                  update({
                    watchProviders: toggleValue(state.watchProviders, val),
                  })
                }
                options={facets.watchProviders}
                searchPlaceholder="Search streaming..."
                selectedValues={state.watchProviders}
              />
            </FilterSection>
          ) : null}

          {facets.languages.length > 0 ? (
            <FilterSection
              activeCount={state.languages.length}
              collapsible
              defaultOpen={state.languages.length > 0}
              title="Language"
            >
              <FilterSelectorList
                label="Languages"
                onToggle={(val) =>
                  update({ languages: toggleValue(state.languages, val) })
                }
                options={facets.languages}
                searchPlaceholder="Search languages..."
                selectedValues={state.languages}
              />
            </FilterSection>
          ) : null}

          {facets.countries.length > 0 ? (
            <FilterSection
              activeCount={state.countries.length}
              collapsible
              defaultOpen={state.countries.length > 0}
              title="Country"
            >
              <FilterSelectorList
                label="Countries"
                onToggle={(val) =>
                  update({ countries: toggleValue(state.countries, val) })
                }
                options={facets.countries}
                searchPlaceholder="Search countries..."
                selectedValues={state.countries}
              />
            </FilterSection>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
