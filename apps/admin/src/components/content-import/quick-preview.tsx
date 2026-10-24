"use client";
import { useEffect, useRef } from "react";
import { AlertCircle, CheckCircle2, Database, RefreshCw } from "lucide-react";
import { Badge, Button, Spinner } from "@townhawll/ui";
import type {
  DiscoveryResult,
  QuickPreview,
} from "@townhawll/content/discovery-contracts";
import {
  catalogueStatus,
  canGenerateCandidate,
  releaseLabel,
  type RequestState,
} from "./presentation";
import { PreviewImage } from "./preview-image";

export function QuickPreviewPanel({
  selected,
  state,
  generating,
  generated,
  generationError,
  onRetry,
  onGenerate,
}: Readonly<{
  selected: DiscoveryResult | null;
  state: RequestState<QuickPreview>;
  generating: boolean;
  generated: boolean;
  generationError: string | null;
  onRetry: () => void;
  onGenerate: () => void;
}>) {
  const matchesRef = useRef<HTMLDetailsElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected && window.matchMedia("(max-width: 1023px)").matches) {
      panelRef.current?.focus({ preventScroll: true });
      panelRef.current?.scrollIntoView({ block: "start" });
    }
  }, [selected]);
  if (!selected)
    return (
      <section
        aria-label="Quick preview"
        className="py-8 text-sm text-foreground-muted"
      >
        <Database aria-hidden="true" className="mb-3 size-5" />
        <h2 className="font-medium text-foreground">Quick Preview</h2>
        <p className="mt-2 max-w-sm leading-6">
          Select a result to check the entire TownHawll catalogue before
          generating a candidate.
        </p>
      </section>
    );
  const summary =
    state.status === "ready" ? state.data.summary : selected.summary;
  const result = state.status === "ready" ? state.data.duplicates : null;
  const existing = result ? [...result.exact, ...result.possible] : [];
  const allowed = result && canGenerateCandidate(result);
  return (
    <section
      aria-labelledby="quick-preview-heading"
      className="min-w-0 scroll-mt-20 focus:outline-none"
      ref={panelRef}
      tabIndex={-1}
    >
      <div
        aria-live="polite"
        className="mb-5 flex flex-wrap items-center gap-2 rounded-md border border-border-default bg-surface-2 px-3 py-2.5 text-sm"
      >
        <Database
          aria-hidden="true"
          className="size-4 shrink-0 text-foreground-muted"
        />
        <span className="font-medium">TownHawll</span>
        {state.status === "loading" && (
          <span className="ml-auto inline-flex items-center gap-2 text-foreground-secondary">
            <Spinner className="size-3.5" /> Checking catalogue…
          </span>
        )}
        {state.status === "error" && (
          <Badge className="ml-auto text-danger">Check Failed</Badge>
        )}
        {result && (
          <Badge
            className={`ml-auto ${allowed ? "text-success" : "text-warning"}`}
          >
            {catalogueStatus(result)}
          </Badge>
        )}
      </div>
      <div className="flex items-start gap-4">
        <PreviewImage
          className="w-24 sm:w-28"
          src={summary.thumbnailUrl}
          title={`${summary.title} poster`}
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-foreground-muted">Quick Preview</p>
          <h2
            className="mt-1 break-words text-xl font-semibold tracking-tight"
            id="quick-preview-heading"
          >
            {summary.title}
          </h2>
          {summary.originalTitle && summary.originalTitle !== summary.title && (
            <p className="mt-1 break-words text-sm text-foreground-secondary">
              {summary.originalTitle}
            </p>
          )}
          <p className="mt-2 text-sm text-foreground-secondary">
            {summary.type === "GAME"
              ? "Game"
              : summary.type === "MOVIE"
                ? "Movie"
                : "Series"}{" "}
            <span aria-hidden="true">·</span>{" "}
            {releaseLabel(summary.releaseDate)}
          </p>
          {summary.gameCategory && (
            <Badge className="mt-2">
              {summary.gameCategory.replaceAll("_", " ")}
            </Badge>
          )}
          <p className="mt-3 break-all text-xs text-foreground-muted">
            {summary.identity.provider} / {summary.identity.entity} /{" "}
            {summary.identity.id}
          </p>
        </div>
      </div>
      {summary.description && (
        <p className="mt-4 whitespace-pre-line break-words text-sm leading-6 text-foreground-secondary">
          {summary.description}
        </p>
      )}
      <div className="mt-5 border-t border-border-subtle pt-4">
        {state.status === "error" ? (
          <div role="alert">
            <p className="flex items-center gap-2 text-sm text-danger">
              <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
              {state.error}
            </p>
            <Button
              className="mt-3"
              onClick={onRetry}
              size="sm"
              variant="secondary"
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              Retry Check
            </Button>
          </div>
        ) : result && allowed ? (
          <>
            <p className="flex gap-2 text-sm text-foreground-secondary">
              <CheckCircle2
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-success"
              />
              No matching canonical title was found. Generation will check
              again.
            </p>
            <Button
              className="mt-4"
              disabled={generating || generated}
              onClick={onGenerate}
            >
              {generating && <Spinner className="size-4" />}
              {generating
                ? "Generating candidate…"
                : generated
                  ? "Candidate Generated"
                  : "Generate Draft"}
            </Button>
            <p className="mt-2 text-xs leading-5 text-foreground-muted">
              Full provider metadata loads only when requested. Nothing is
              imported or published.
            </p>
          </>
        ) : result ? (
          <>
            <p className="text-sm leading-6 text-foreground-secondary">
              {result.exact.length
                ? "This identity already belongs to the catalogue. A second title cannot be generated."
                : "Potential matches need explicit editorial resolution before generation."}
            </p>
            <Button
              className="mt-3"
              onClick={() => {
                if (matchesRef.current) {
                  matchesRef.current.open = true;
                  matchesRef.current.querySelector("summary")?.focus();
                }
              }}
              size="sm"
              variant="secondary"
            >
              Review Matches
            </Button>
            <p className="mt-2 text-xs leading-5 text-foreground-muted">
              Existing-title editing, restore actions and match resolution are
              not available here yet.
            </p>
          </>
        ) : (
          <p className="text-sm text-foreground-muted">
            The catalogue check must succeed before generation.
          </p>
        )}
        {generationError && (
          <p className="mt-3 text-sm text-danger" role="alert">
            {generationError}
          </p>
        )}
      </div>
      {result && !allowed && (
        <details
          className="mt-4 rounded-md bg-surface-2 p-3"
          ref={matchesRef}
          open={result.exact.length > 0}
        >
          <summary className="cursor-pointer text-sm font-medium">
            Catalogue matches ({existing.length}
            {result.truncated ? "+" : ""})
          </summary>
          <ul className="mt-3 space-y-4">
            {existing.map((match) => (
              <li
                className="border-t border-border-subtle pt-3 first:border-0 first:pt-0"
                key={match.titleId}
              >
                <p className="break-words text-sm font-medium">{match.title}</p>
                <div className="mt-1 flex flex-wrap gap-2">
                  <Badge>
                    {match.deleted ? "Deleted" : match.publicationStatus}
                  </Badge>
                  <span className="break-all text-xs text-foreground-muted">
                    {match.titleId}
                  </span>
                </div>
                <ul className="mt-2 space-y-1 text-xs text-foreground-secondary">
                  {match.evidence.map((evidence, index) => (
                    <li className="break-words" key={index}>
                      {evidence.kind.replaceAll("_", " ")}: {evidence.value}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          {result.truncated && (
            <p className="mt-3 text-xs text-warning">
              The bounded check returned more matches than can be shown.
              Generation remains blocked.
            </p>
          )}
        </details>
      )}
      <p className="mt-5 text-xs leading-5 text-foreground-muted">
        Source fetched {new Date(summary.provenance.fetchedAt).toLocaleString()}
        . Private and unpublished catalogue records are included in checks.
      </p>
    </section>
  );
}
