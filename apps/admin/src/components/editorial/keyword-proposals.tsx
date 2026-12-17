"use client";
import { KEYWORD_GROUPS } from "@townhawll/content/taxonomy";
import type { KeywordProposal } from "@townhawll/ai/keyword-proposal";
import { EditorButton as Button, type SectionProps } from "./fields";

const withheldReasons: Record<
  KeywordProposal["diagnostics"][number]["code"],
  string
> = {
  INVALID_ITEM: "The suggestion did not match the required response format.",
  UNAVAILABLE:
    "This keyword is not available for AI suggestions for this title.",
  DUPLICATE: "The AI returned this keyword more than once.",
  INVALID_EVIDENCE: "The cited description excerpts were missing or repeated.",
  INSUFFICIENT_SUPPORT:
    "Withheld by the previous wording-based policy. Regenerate to review under the current policy.",
  SPOILER:
    "Withheld by the previous spoiler policy. Regenerate to review under the current policy.",
  REDUNDANT:
    "Withheld by the previous overlap policy. Regenerate to review under the current policy.",
  LIMIT: "The suggestion exceeded the proposal size limit.",
};

export function KeywordProposals({
  keywordEnrichment: ai,
  edits,
  taxonomy,
}: Pick<SectionProps, "keywordEnrichment" | "edits" | "taxonomy">) {
  if (!ai)
    return (
      <p className="text-xs text-foreground-muted">
        Keyword generation is unavailable. Manual selection is available.
      </p>
    );
  const { state, pending, dirty } = ai,
    proposal = state?.keywordProposal,
    running = state?.status === "PENDING" || state?.status === "RUNNING",
    reviews = edits.aiReviews?.find(
      (review) => review.operationId === state?.operationId,
    );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-foreground-muted">
          Suggestions use supplied descriptions. Admins judge relevance and
          accuracy.
        </p>
        <Button
          variant="secondary"
          disabled={pending || running}
          onClick={() => void ai.onGenerate()}
        >
          {ai.generating
            ? "Requesting…"
            : running
              ? state?.status === "PENDING"
                ? "Queued…"
                : "Generating…"
              : state
                ? "Regenerate keywords"
                : "Generate keywords"}
        </Button>
      </div>
      {ai.error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-xs text-red-400">
            {ai.error}
          </p>
          {ai.onRetry && (
            <Button variant="ghost" onClick={ai.onRetry}>
              Retry status
            </Button>
          )}
        </div>
      )}
      {state?.stale && (
        <p className="text-xs text-foreground-muted">
          These suggestions use an older draft, taxonomy or validation policy.
          Regenerate to review current suggestions.
        </p>
      )}
      {!proposal && (
        <p role="status" className="text-xs text-foreground-muted">
          {running
            ? "Keyword generation continues in the background. You can keep editing."
            : state?.status === "FAILED"
              ? "Generation failed. Your selected keywords are unchanged."
              : state?.status === "CANCELLED"
                ? "Generation was cancelled. Your selections are unchanged."
                : "Generate optional suggestions or choose keywords manually."}
        </p>
      )}
      {proposal && !proposal.suggestions.length && (
        <p role="status" className="text-xs text-foreground-muted">
          Completed with no keyword suggestions to review. Nothing needs to be
          selected.
        </p>
      )}
      {proposal?.suggestions.map((suggestion) => {
        const term = taxonomy?.terms.find((term) => term.id === suggestion.id);
        if (!term) return null;
        const selected = edits.canonicalTaxonomy?.keywordIds.includes(
            suggestion.id as `keywords:${string}`,
          ),
          decision = reviews?.keywords?.find(
            (row) => row.id === suggestion.id,
          )?.decision,
          blocked = !state?.actionable || pending || !!decision,
          saving =
            ai.pendingDecision?.id === suggestion.id
              ? ai.pendingDecision.decision
              : undefined;
        return (
          <article
            key={suggestion.id}
            className="border-b border-border-subtle py-2 last:border-0"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[13px] font-medium">{term.name}</h4>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  disabled={blocked || selected}
                  aria-label={`Add ${term.name} from AI suggestions`}
                  onClick={() =>
                    void ai.onDecide("keyword", "ACCEPTED", suggestion.id)
                  }
                >
                  {saving === "ACCEPTED"
                    ? "Saving…"
                    : selected || decision === "ACCEPTED"
                      ? "Selected"
                      : "Add"}
                </Button>
                <Button
                  variant="ghost"
                  disabled={blocked}
                  aria-label={`Reject ${term.name} AI suggestion`}
                  onClick={() =>
                    void ai.onDecide("keyword", "REJECTED", suggestion.id)
                  }
                >
                  {saving === "REJECTED"
                    ? "Saving…"
                    : decision === "REJECTED"
                      ? "Rejected"
                      : "Reject"}
                </Button>
              </div>
            </div>
            <p className="text-[11px] text-foreground-muted">
              {KEYWORD_GROUPS.find((group) => group.id === term.group)?.name} ·{" "}
              {suggestion.basis === "DIRECT"
                ? "AI-reported basis: direct"
                : "AI-reported basis: interpretation"}
            </p>
            <p className="mt-1 text-xs leading-5 text-foreground-muted">
              {suggestion.rationale}
            </p>
            <details className="mt-1 text-xs text-foreground-muted">
              <summary className="cursor-pointer">
                Evidence & review notes
              </summary>
              {suggestion.evidence.map((source) => (
                <figure key={source.id} className="mt-2">
                  <blockquote className="border-l border-border-subtle pl-2">
                    {source.excerpt}
                  </blockquote>
                  <figcaption className="mt-1 break-all text-[11px]">
                    {source.sourceId}
                  </figcaption>
                </figure>
              ))}
              {suggestion.warnings.map((warning) => (
                <p key={warning} className="mt-2">
                  {warning}
                </p>
              ))}
            </details>
          </article>
        );
      })}
      {dirty && proposal && state?.actionable && (
        <p className="text-xs text-foreground-muted">
          Adding or rejecting a suggestion saves your current edits first.
        </p>
      )}
      {!!proposal?.diagnostics.length && (
        <details className="text-xs text-foreground-muted">
          <summary className="cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            {proposal.diagnostics.length} suggestions withheld by validation
          </summary>
          <ul className="mt-2 space-y-2">
            {proposal.diagnostics.map((diagnostic, index) => {
              const term = taxonomy?.terms.find(
                (term) => term.id === diagnostic.id,
              );
              return (
                <li key={`${diagnostic.id}:${diagnostic.code}:${index}`}>
                  <span className="font-medium text-foreground">
                    {term?.name ?? diagnostic.id ?? "Unidentified keyword"}
                  </span>
                  <p className="mt-0.5 leading-5">
                    {withheldReasons[diagnostic.code]}
                  </p>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
