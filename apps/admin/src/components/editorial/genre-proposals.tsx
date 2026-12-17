"use client";
import type { SectionProps } from "./fields";
import { EditorButton as Button } from "./fields";
export function GenreProposals({
  enrichment,
  taxonomy,
  edits,
}: Pick<SectionProps, "enrichment" | "taxonomy" | "edits">) {
  if (!enrichment)
    return (
      <p className="text-xs text-foreground-muted">
        No AI suggestions available.
      </p>
    );
  const { state, pending, genreBlockReason } = enrichment;
  const reviews = edits.aiReviews?.find(
    (review) => review.operationId === state?.operationId,
  );
  return (
    <div className="space-y-2">
      {enrichment.error && (
        <p role="alert" className="text-xs text-red-400">
          {enrichment.error}
        </p>
      )}
      {!state?.proposal && (
        <p className="text-xs text-foreground-muted">
          {state?.status === "PENDING" || state?.status === "RUNNING"
            ? "Generating suggestions…"
            : state?.status === "FAILED"
              ? "Generation failed. Manual selection is available."
              : "Generate overview & genres in Basics."}
        </p>
      )}
      {state?.stale && (
        <p className="text-xs text-foreground-muted">
          Suggestions are from an older draft or taxonomy. Regenerate in Basics.
        </p>
      )}
      {state?.proposal?.genres.suggestions.map((genre) => {
        const term = taxonomy?.terms.find((item) => item.id === genre.id),
          selected = edits.canonicalTaxonomy?.genreIds.some(
            (id) => id === genre.id,
          ),
          decision = reviews?.genres.find(
            (row) => row.id === genre.id,
          )?.decision,
          saving =
            enrichment.pendingDecision?.id === genre.id
              ? enrichment.pendingDecision.decision
              : undefined;
        if (!term) return null;
        return (
          <div
            key={genre.id}
            className="border-b border-border-subtle py-2 last:border-0"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium">{term.name}</span>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  disabled={
                    !state.actionable ||
                    pending ||
                    !!genreBlockReason ||
                    !!decision ||
                    selected
                  }
                  onClick={() => {
                    void enrichment.onDecide("genre", "ACCEPTED", genre.id);
                  }}
                >
                  {saving === "ACCEPTED"
                    ? "Saving…"
                    : decision === "ACCEPTED" || selected
                      ? "Selected"
                      : "Add"}
                </Button>
                <Button
                  variant="ghost"
                  disabled={
                    !state.actionable ||
                    pending ||
                    !!genreBlockReason ||
                    !!decision
                  }
                  onClick={() => {
                    void enrichment.onDecide("genre", "REJECTED", genre.id);
                  }}
                >
                  {saving === "REJECTED"
                    ? "Saving…"
                    : decision === "REJECTED"
                      ? "Rejected"
                      : "Reject"}
                </Button>
              </div>
            </div>
            <p className="mt-1 text-xs leading-5 text-foreground-muted">
              {genre.rationale}
            </p>
            <details className="mt-1 text-xs text-foreground-muted">
              <summary className="cursor-pointer">Evidence</summary>
              <p className="mt-1 break-all">{genre.evidenceIds.join(" · ")}</p>
            </details>
          </div>
        );
      })}
      {state?.proposal && !state.proposal.genres.suggestions.length && (
        <p className="text-xs text-foreground-muted">
          No supported genre suggestions. Choose manually.
        </p>
      )}
      {genreBlockReason && state?.proposal && (
        <p className="text-xs text-foreground-muted">{genreBlockReason}</p>
      )}
    </div>
  );
}
