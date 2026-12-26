"use client";
import { useRef, useState } from "react";
import { editorialField, missing } from "@townhawll/content/editorial";
import { SkeletonBlock } from "@/components/admin/admin-skeleton";
import type { SectionProps } from "./fields";
import { EditorButton as Button, TextField } from "./fields";

function OverviewText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div>
      <p className="whitespace-pre-wrap break-words text-[13px] leading-5 text-foreground-secondary">
        {expanded || text.length <= 700 ? text : `${text.slice(0, 700)}…`}
      </p>
      {text.length > 700 && (
        <Button
          variant="ghost"
          className="mt-1 px-0"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show less" : "Show full overview"}
        </Button>
      )}
    </div>
  );
}

export function OverviewEditor({
  document,
  edits,
  onChange,
  enrichment,
}: Pick<SectionProps, "document" | "edits" | "onChange" | "enrichment">) {
  const source = document.source.title.overview,
    provider = source.state === "known" ? source.value : "";
  const final = edits.changes.title?.overview,
    text = final?.state === "known" ? final.value : "";
  const selection = edits.overviewSelection,
    ai = enrichment?.state?.proposal?.overview;
  const decision = edits.aiReviews?.find(
    (review) => review.operationId === enrichment?.state?.operationId,
  )?.overview;
  const saving =
    enrichment?.pendingDecision?.field === "overview"
      ? enrichment.pendingDecision.decision
      : undefined;
  const dialog = useRef<HTMLDialogElement>(null),
    [replacement, setReplacement] = useState<
      "PROVIDER" | "AI" | "CUSTOM" | null
    >(null);
  const running =
    enrichment?.state?.status === "PENDING" ||
    enrichment?.state?.status === "RUNNING";
  const waitingForOverview =
    !ai && !enrichment?.error && (enrichment?.generating || running);
  async function choose(
    value: "PROVIDER" | "AI" | "CUSTOM",
    confirmed = false,
  ) {
    const next =
      value === "PROVIDER" ? provider : value === "AI" ? (ai?.text ?? "") : "";
    if (!confirmed && text && text !== next) {
      setReplacement(value);
      dialog.current?.showModal();
      return;
    }
    if (value === "AI") {
      await enrichment?.onDecide("overview", "ACCEPTED", undefined, confirmed);
      return;
    }
    onChange({
      ...edits,
      overviewSelection: { source: value, operationId: null },
      changes: {
        ...edits.changes,
        title: {
          ...edits.changes.title,
          overview: next
            ? editorialField(next, document.source.title.mappings[0]!)
            : missing,
        },
      },
    });
  }
  return (
    <section aria-label="Overview comparison" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold">Overview</h3>
        {enrichment && (
          <Button
            variant="secondary"
            disabled={enrichment.pending || running}
            onClick={() => {
              void enrichment.onGenerate();
            }}
          >
            {enrichment.generating
              ? "Requesting…"
              : running
                ? "Generating…"
                : enrichment.state
                  ? "Regenerate overview & genres"
                  : "Generate overview & genres"}
          </Button>
        )}
      </div>
      {enrichment?.error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-xs text-red-400">
            {enrichment.error}
          </p>
          {enrichment.onRetry && (
            <Button variant="ghost" onClick={enrichment.onRetry}>
              Retry status
            </Button>
          )}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <article className="flex flex-col gap-3 rounded-md border border-border-default p-3">
          <h4 className="text-xs font-semibold">
            {document.source.title.identity.provider} Overview
          </h4>
          <OverviewText text={provider || "No provider overview available."} />
          <div className="mt-auto">
            <Button
              variant="secondary"
              disabled={!provider || enrichment?.pending}
              aria-pressed={selection?.source === "PROVIDER"}
              onClick={() => {
                void choose("PROVIDER");
              }}
            >
              Use provider overview
            </Button>
          </div>
        </article>
        <article className="flex flex-col gap-3 rounded-md border border-border-default p-3">
          <h4 className="text-xs font-semibold">
            AI-Generated Overview
            {decision ? (
              <span className="ml-2 font-normal text-foreground-muted">
                {decision === "ACCEPTED" ? "Selected" : "Rejected"}
              </span>
            ) : ai?.status === "REVIEW_NEEDED" ? (
              <span className="ml-2 font-normal text-warning">
                Needs review
              </span>
            ) : null}
          </h4>
          {waitingForOverview && (
            <div
              aria-hidden="true"
              className="space-y-2 motion-safe:animate-pulse"
            >
              <SkeletonBlock className="h-3 w-full" />
              <SkeletonBlock className="h-3 w-5/6" />
              <SkeletonBlock className="h-3 w-3/5" />
            </div>
          )}
          <p
            role={waitingForOverview ? "status" : undefined}
            className="whitespace-pre-wrap text-[13px] leading-5 text-foreground-secondary"
          >
            {ai?.text ??
              (running
                ? "Generation continues in the background. You can keep editing."
                : waitingForOverview
                  ? "Requesting an overview…"
                  : enrichment?.state?.status === "FAILED"
                    ? "Generation failed. Provider text and saved edits are available."
                    : "Generate a proposal to compare it with the provider overview.")}
          </p>
          {enrichment?.state?.stale && (
            <p className="text-xs text-foreground-muted">
              The draft or taxonomy changed. Regenerate before using this
              proposal.
            </p>
          )}
          {!!ai?.diagnostics.length && (
            <details className="text-xs text-foreground-muted">
              <summary className="cursor-pointer">Review notes</summary>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {ai.diagnostics.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </details>
          )}
          {!!ai?.evidenceIds.length && (
            <details className="text-xs text-foreground-muted">
              <summary className="cursor-pointer">Provider evidence</summary>
              <ul className="mt-2 space-y-1 break-all">
                {ai.evidenceIds.map((id) => (
                  <li key={id}>{id}</li>
                ))}
              </ul>
            </details>
          )}
          <div className="mt-auto flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={
                !!decision ||
                !ai?.text ||
                !enrichment?.state?.actionable ||
                enrichment.pending
              }
              aria-pressed={
                selection?.source === "AI" &&
                selection.operationId === enrichment?.state?.operationId
              }
              onClick={() => {
                void choose("AI");
              }}
            >
              {saving === "ACCEPTED" ? "Saving…" : "Use AI overview"}
            </Button>
            {ai?.text && (
              <Button
                variant="ghost"
                disabled={
                  !!decision ||
                  !enrichment?.state?.actionable ||
                  enrichment.pending
                }
                onClick={() => {
                  void enrichment?.onDecide("overview", "REJECTED");
                }}
              >
                {saving === "REJECTED" ? "Saving…" : "Reject"}
              </Button>
            )}
          </div>
        </article>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="ghost"
          aria-pressed={selection?.source === "CUSTOM"}
          onClick={() => {
            void choose("CUSTOM");
          }}
        >
          Write custom overview
        </Button>
        {!selection && (
          <span className="text-xs text-foreground-muted">
            Choose a source when you’re ready.
          </span>
        )}
        {enrichment?.dirty && enrichment.state?.proposal && (
          <span className="text-xs text-foreground-muted">
            Choosing or rejecting the AI overview saves your current edits
            first.
          </span>
        )}
      </div>
      {selection && (
        <TextField
          label="Final overview"
          multiline
          maxLength={100000}
          value={text}
          onChange={(value) =>
            onChange({
              ...edits,
              changes: {
                ...edits.changes,
                title: {
                  ...edits.changes.title,
                  overview: value.trim()
                    ? editorialField(value, document.source.title.mappings[0]!)
                    : missing,
                },
              },
            })
          }
        />
      )}
      <dialog
        ref={dialog}
        className="w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-border-default bg-surface-1 p-5 text-foreground backdrop:bg-black/70"
        aria-labelledby="replace-overview-heading"
      >
        <h3 id="replace-overview-heading" className="text-sm font-semibold">
          Replace the final overview?
        </h3>
        <p className="mt-2 text-[13px] text-foreground-muted">
          Your current text will be replaced by this choice.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => dialog.current?.close()}>
            Keep current text
          </Button>
          <Button
            onClick={() => {
              dialog.current?.close();
              if (replacement) void choose(replacement, true);
            }}
          >
            Replace overview
          </Button>
        </div>
      </dialog>
    </section>
  );
}
