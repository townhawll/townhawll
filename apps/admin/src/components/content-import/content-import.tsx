"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Film, Gamepad2, Search, Tv, ChevronDown } from "lucide-react";
import { Badge, Button, Input, Label, Spinner, cn } from "@townhawll/ui";
import type {
  DiscoveryResult,
  DiscoverySearch,
  DiscoverySearchPage,
  DiscoveryType,
  QuickPreview,
  EditorialCandidateHandoff,
  GenerateCandidateResult,
  DistinctTitleDecision,
} from "@townhawll/content/discovery-contracts";
import { createLatestRequest } from "@/lib/latest-request";
import {
  CONTENT_LABELS,
  catalogueStatus,
  canGenerateCandidate,
  releaseLabel,
  gameCategoryLabel,
  type RequestState,
} from "./presentation";
import { QuickPreviewPanel } from "./quick-preview";
import { PreviewImage } from "./preview-image";
import { GeneratedCandidate } from "./generated-candidate";

async function discoveryRequest<T>(
  body: object,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/content/discovery", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => null);
  if (typeof payload !== "object" || payload === null || !("ok" in payload))
    throw new Error("The request could not be completed. Please try again.");
  if (payload.ok !== true || !response.ok)
    throw new Error(
      "error" in payload && typeof payload.error === "string"
        ? payload.error
        : "The request could not be completed. Please try again.",
    );
  if (!("data" in payload))
    throw new Error("The response was incomplete. Please try again.");
  return payload.data as T;
}
const key = (result: DiscoveryResult) =>
  `${result.summary.identity.provider}:${result.summary.identity.entity}:${result.summary.identity.id}`;
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Please try again.";

export function ContentImport({
  children,
  initialGameId,
}: Readonly<{ children?: ReactNode; initialGameId?: string | undefined }>) {
  const router = useRouter();
  const [type, setType] = useState<DiscoveryType>("GAME");
  const [query, setQuery] = useState("");
  const [providerId, setProviderId] = useState("");
  const [rows, setRows] = useState<DiscoveryResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [selected, setSelected] = useState<DiscoveryResult | null>(null);
  const [quick, setQuick] = useState<RequestState<QuickPreview>>({
    status: "idle",
  });
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState<EditorialCandidateHandoff | null>(
    null,
  );
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, string>>({});
  const [searchLane] = useState(createLatestRequest);
  const [checkLane] = useState(createLatestRequest);
  const [generateLane] = useState(createLatestRequest);
  const lastSearch = useRef<DiscoverySearch | null>(null);
  const pendingSearchKey = useRef<string | null>(null);
  const initialSearchStarted = useRef(false);
  useEffect(
    () => () => {
      searchLane.cancel();
      checkLane.cancel();
      generateLane.cancel();
    },
    [searchLane, checkLane, generateLane],
  );

  function clearSelection() {
    checkLane.cancel();
    generateLane.cancel();
    setSelected(null);
    setQuick({ status: "idle" });
    setGenerating(false);
    setGenerated(null);
    setGenerationError(null);
  }
  function changeType(value: DiscoveryType) {
    searchLane.cancel();
    pendingSearchKey.current = null;
    clearSelection();
    setType(value);
    setRows([]);
    setNextPage(null);
    setSearched(false);
    setSearching(false);
    setSearchError(null);
    setChecked({});
    lastSearch.current = null;
  }
  async function search(input: DiscoverySearch, append = false) {
    const inputKey = JSON.stringify(input);
    if (pendingSearchKey.current === inputKey) return;
    const request = searchLane.start();
    pendingSearchKey.current = inputKey;
    if (!append) {
      clearSelection();
      setRows([]);
      setChecked({});
      setNextPage(null);
    }
    setSearching(true);
    setSearchError(null);
    setSearched(true);
    lastSearch.current = input;
    try {
      const data = await discoveryRequest<DiscoverySearchPage>(
        { action: "search", input },
        request.signal,
      );
      if (!request.isCurrent()) return;
      setRows((previous) =>
        append
          ? [
              ...new Map(
                [...previous, ...data.results].map((result) => [
                  key(result),
                  result,
                ]),
              ).values(),
            ]
          : data.results,
      );
      setNextPage(data.nextPage);
    } catch (error) {
      if (request.isCurrent()) setSearchError(message(error));
    } finally {
      if (request.isCurrent()) {
        setSearching(false);
        pendingSearchKey.current = null;
      }
    }
  }
  async function select(result: DiscoveryResult) {
    const request = checkLane.start();
    generateLane.cancel();
    setSelected(result);
    setQuick({ status: "loading" });
    setGenerating(false);
    setGenerated(null);
    setGenerationError(null);
    try {
      const data = await discoveryRequest<QuickPreview>(
        { action: "check", source: result.source },
        request.signal,
      );
      if (!request.isCurrent()) return;
      setQuick({ status: "ready", data });
      setChecked((previous) => ({
        ...previous,
        [key(result)]: catalogueStatus(data.duplicates),
      }));
    } catch (error) {
      if (request.isCurrent()) {
        setQuick({ status: "error", error: message(error) });
        setChecked((previous) => ({
          ...previous,
          [key(result)]: "Check Failed",
        }));
      }
    }
  }
  async function generate(distinctTitle?: DistinctTitleDecision) {
    if (
      !selected ||
      generating ||
      generated ||
      selected.summary.gameCategory === "BUNDLE" ||
      quick.status !== "ready" ||
      (!canGenerateCandidate(quick.data.duplicates) &&
        (!distinctTitle ||
          quick.data.duplicates.exact.length > 0 ||
          quick.data.duplicates.truncated))
    )
      return;
    const request = generateLane.start();
    setGenerating(true);
    setGenerationError(null);
    try {
      const result = await discoveryRequest<GenerateCandidateResult>(
        {
          action: "generate",
          source: selected.source,
          ...(distinctTitle ? { distinctTitle } : {}),
        },
        request.signal,
      );
      if (!request.isCurrent()) return;
      if (result.status === "blocked") {
        setQuick({ status: "ready", data: result.preview });
        setChecked((previous) => ({
          ...previous,
          [key(selected)]: catalogueStatus(result.preview.duplicates),
        }));
      } else if (result.status === "draft")
        router.push(`/content/drafts/${result.draftId}`);
      else setGenerated(result.handoff);
    } catch (error) {
      if (request.isCurrent()) setGenerationError(message(error));
    } finally {
      if (request.isCurrent()) setGenerating(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void search({ mode: "query", type, query: query.trim(), page: 1 });
  }
  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void search({ mode: "id", type, id: providerId.trim() });
  }
  useEffect(() => {
    if (!initialGameId || initialSearchStarted.current) return;
    initialSearchStarted.current = true;
    setType("GAME");
    setProviderId(initialGameId);
    void search({ mode: "id", type: "GAME", id: initialGameId });
  }, [initialGameId, search]);
  const provider = type === "GAME" ? "IGDB" : "TMDB";
  return (
    <div className="mx-auto w-full max-w-7xl">
      <header>
        <p className="text-sm font-medium text-accent">Content</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
          Import Content
        </h1>
        <p className="mt-2 text-sm leading-6 text-foreground-secondary">
          Search a provider, check TownHawll, then generate a candidate for
          editorial review.
        </p>
      </header>
      {children}
      <div className="mt-6 border-y border-border-default py-4">
        <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
          <fieldset>
            <legend className="mb-2 text-xs font-medium text-foreground-secondary">
              Content type
            </legend>
            <div className="flex gap-1 rounded-md bg-surface-2 p-1">
              {(
                [
                  ["GAME", Gamepad2],
                  ["MOVIE", Film],
                  ["SERIES", Tv],
                ] as const
              ).map(([value, Icon]) => (
                <Button
                  aria-pressed={type === value}
                  className="gap-1.5"
                  key={value}
                  onClick={() => changeType(value)}
                  size="sm"
                  variant={type === value ? "primary" : "ghost"}
                >
                  <Icon aria-hidden="true" className="size-3.5" />
                  {CONTENT_LABELS[value]}
                </Button>
              ))}
            </div>
          </fieldset>
          <div className="min-w-0 basis-48 flex-1">
            <Label className="mb-2 block text-xs" htmlFor="provider-search">
              Search {provider}
            </Label>
            <Input
              autoComplete="off"
              id="provider-search"
              maxLength={200}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={
                type === "GAME"
                  ? "Search game titles…"
                  : type === "MOVIE"
                    ? "Search movies…"
                    : "Search series…"
              }
              value={query}
            />
          </div>
          <Button disabled={!query.trim()} type="submit" variant="secondary">
            {searching ? (
              <Spinner className="size-4" />
            ) : (
              <Search aria-hidden="true" className="size-4" />
            )}
            Search
          </Button>
        </form>
        <details className="mt-3">
          <summary className="w-fit cursor-pointer text-xs text-foreground-muted">
            Advanced: exact provider ID
          </summary>
          <form
            className="mt-3 flex max-w-md flex-wrap items-end gap-2"
            onSubmit={lookup}
          >
            <div className="min-w-0 flex-1">
              <Label className="mb-1.5 block text-xs" htmlFor="provider-id">
                {provider}{" "}
                {type === "GAME"
                  ? "game"
                  : type === "MOVIE"
                    ? "movie"
                    : "series"}{" "}
                ID
              </Label>
              <Input
                autoComplete="off"
                id="provider-id"
                inputMode="numeric"
                maxLength={10}
                onChange={(event) => setProviderId(event.target.value)}
                placeholder="e.g. 123"
                value={providerId}
              />
            </div>
            <Button
              disabled={!providerId.trim()}
              size="md"
              type="submit"
              variant="secondary"
            >
              Find ID
            </Button>
            <p className="basis-full text-xs text-foreground-muted">
              Exact identity lookup in the selected namespace. No name matching.
            </p>
          </form>
        </details>
      </div>
      <div className="mt-5 grid min-w-0 gap-6 lg:grid-cols-[minmax(18rem,0.9fr)_minmax(0,1.2fr)] xl:gap-8">
        <section
          aria-labelledby="search-results-heading"
          className="min-w-0 lg:border-r lg:border-border-subtle lg:pr-6 xl:pr-8"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold" id="search-results-heading">
              Search Results
            </h2>
            <span className="text-xs text-foreground-muted">
              {rows.length ? `${rows.length} shown · ` : ""}
              {provider}
            </span>
          </div>
          {searchError && (
            <p
              className="mb-4 rounded-md bg-surface-2 p-3 text-sm text-danger"
              role="alert"
            >
              {searchError}
            </p>
          )}
          {!searched && (
            <p className="py-5 text-sm leading-6 text-foreground-muted">
              Search by title, or use an exact provider ID.
            </p>
          )}
          {searching && !rows.length && (
            <div
              aria-label="Searching provider"
              className="space-y-3"
              role="status"
            >
              {[1, 2, 3].map((n) => (
                <div className="flex gap-3 py-2" key={n}>
                  <div className="h-16 w-11 rounded bg-surface-2" />
                  <div className="flex-1 space-y-2 pt-2">
                    <div className="h-3 w-3/4 rounded bg-surface-2" />
                    <div className="h-3 w-1/2 rounded bg-surface-2" />
                  </div>
                </div>
              ))}
              <span className="sr-only">Searching…</span>
            </div>
          )}
          {searched && !searching && !rows.length && !searchError && (
            <p className="py-5 text-sm leading-6 text-foreground-secondary">
              No results found. Try another title or check the provider ID.
            </p>
          )}
          <ul aria-label="Provider results" className="space-y-1">
            {rows.map((result) => {
              const summary = result.summary,
                resultKey = key(result),
                active = selected && key(selected) === resultKey;
              return (
                <li key={resultKey}>
                  <button
                    aria-pressed={!!active}
                    className={cn(
                      "flex w-full cursor-pointer items-start gap-3 rounded-md border border-transparent p-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:outline focus-visible:outline-accent",
                      active && "border-accent/50 bg-accent-muted",
                    )}
                    onClick={() => {
                      void select(result);
                    }}
                    type="button"
                  >
                    <PreviewImage
                      className="w-11"
                      src={summary.thumbnailUrl}
                      title={`${summary.title} cover`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block wrap-break-word text-sm font-medium leading-5">
                        {summary.title}
                      </span>
                      {summary.originalTitle &&
                        summary.originalTitle !== summary.title && (
                          <span className="mt-0.5 block truncate text-xs text-foreground-muted">
                            {summary.originalTitle}
                          </span>
                        )}
                      <span className="mt-1 block text-xs text-foreground-secondary">
                        {releaseLabel(summary.releaseDate)} ·{" "}
                        {summary.identity.provider}
                      </span>
                      {summary.gameCategory && (
                        <span className="mt-1 block text-[11px] text-foreground-muted">
                          {gameCategoryLabel(summary.gameCategory)}
                        </span>
                      )}
                      {checked[resultKey] && (
                        <Badge className="mt-1.5 text-[10px]">
                          Checked: {checked[resultKey]}
                        </Badge>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {nextPage && (
            <Button
              className="mt-4 w-full"
              disabled={searching}
              onClick={() => {
                const previous = lastSearch.current;
                if (previous?.mode === "query")
                  void search({ ...previous, page: nextPage }, true);
              }}
              variant="secondary"
            >
              {searching ? (
                <Spinner className="size-4" />
              ) : (
                <ChevronDown aria-hidden="true" className="size-4" />
              )}
              Load More
            </Button>
          )}
          <p aria-live="polite" className="mt-3 text-xs text-foreground-muted">
            {searching
              ? "Searching provider…"
              : rows.length
                ? "Full metadata has not been fetched for these results."
                : ""}
          </p>
        </section>
        <div className={cn("min-w-0", selected && "order-first lg:order-0")}>
          <QuickPreviewPanel
            generated={!!generated}
            generating={generating}
            generationError={generationError}
            onGenerate={(decision) => {
              void generate(decision);
            }}
            onRetry={() => {
              if (selected) void select(selected);
            }}
            selected={selected}
            state={quick}
          />
          {generated && <GeneratedCandidate handoff={generated} />}
        </div>
      </div>
    </div>
  );
}
