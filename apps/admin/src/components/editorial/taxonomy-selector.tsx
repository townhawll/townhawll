"use client";
import { useId, useRef, useState, type ReactNode } from "react";
import { Check, Plus, X } from "lucide-react";
import { Checkbox } from "@townhawll/ui";
import {
  approvedGenres,
  approvedKeywords,
  KEYWORD_GROUPS,
  canonicalTaxonomySchema,
  providerTaxonomyMatches,
  searchTaxonomy,
  taxonomyTerm,
  toggleTaxonomySelection,
  type CanonicalTaxonomySelection,
  type ProviderTaxonomyReference,
  type TaxonomyMediaType,
  type TaxonomyTerm,
} from "@townhawll/content/taxonomy";
import { EditorButton as Button, TextField } from "./fields";

export function TaxonomySelector({
  kind,
  terms: vocabulary = [],
  type,
  selection,
  references,
  adminConfirmedAnime,
  onChange,
  aiSuggestions,
}: Readonly<{
  kind: "genres" | "keywords";
  terms?: readonly TaxonomyTerm[];
  type: TaxonomyMediaType;
  selection: CanonicalTaxonomySelection;
  references: readonly ProviderTaxonomyReference[];
  adminConfirmedAnime: boolean;
  onChange: (selection: CanonicalTaxonomySelection) => void;
  aiSuggestions?: ReactNode;
}>) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(20);
  const [pending, setPending] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [explicit, setExplicit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const terms =
    kind === "genres"
      ? approvedGenres(type, vocabulary)
      : approvedKeywords(type, vocabulary);
  const ids = kind === "genres" ? selection.genreIds : selection.keywordIds;
  const matches = providerTaxonomyMatches(kind, type, references, vocabulary);
  const results = searchTaxonomy(terms, query);
  const visible = results.slice(0, limit);
  const noun = kind === "genres" ? "genre" : "keyword";
  function add(term: TaxonomyTerm) {
    if (ids.some((value) => value === term.id)) return;
    if (term.condition) {
      if (!adminConfirmedAnime) return;
      setPending(term.id);
      setUrl("");
      setNote("");
      setExplicit(false);
      setError(null);
      dialog.current?.showModal();
    } else onChange(toggleTaxonomySelection(selection, kind, term.id));
  }
  function item(term: TaxonomyTerm, providerLabels?: string) {
    const selected = ids.some((value) => value === term.id);
    const needsAnime = !!term.condition && !adminConfirmedAnime;
    return (
      <div
        key={term.id}
        className="flex items-start gap-3 border-b border-border-subtle py-2.5 last:border-0"
      >
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium">{term.name}</p>
          {providerLabels ? (
            <p className="mt-0.5 text-xs text-foreground-muted">
              {providerLabels}
            </p>
          ) : (
            term.definition && (
              <p
                className="mt-0.5 line-clamp-2 text-xs leading-5 text-foreground-muted"
                title={term.definition}
              >
                {term.definition}
              </p>
            )
          )}
          {needsAnime && (
            <p className="mt-1 text-xs text-foreground-muted">
              Confirm anime in Basics to select.
            </p>
          )}
          {!!term.condition && adminConfirmedAnime && !selected && (
            <p className="mt-1 text-xs text-foreground-muted">
              Explicit source classification required.
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          disabled={selected || needsAnime}
          onClick={() => add(term)}
          aria-label={selected ? `${term.name} selected` : `Add ${term.name}`}
          className="mt-0.5 h-7 shrink-0 px-2"
        >
          {selected ? (
            <Check className="size-3.5" aria-hidden="true" />
          ) : (
            <Plus className="size-3.5" aria-hidden="true" />
          )}
          <span className="text-xs">{selected ? "Selected" : "Add"}</span>
        </Button>
      </div>
    );
  }
  return (
    <>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(15rem,0.85fr)_minmax(0,1.15fr)]">
        <div className="min-w-0 space-y-5">
          <section
            aria-labelledby={`${id}-selected`}
            className="rounded-md border border-border-default p-3.5"
          >
            <h3 id={`${id}-selected`} className="mb-3 text-xs font-semibold">
              Final selected {kind}{" "}
              <span className="ml-1 font-normal text-foreground-muted">
                {ids.length}
              </span>
            </h3>
            {ids.length ? (
              <ul
                className="flex flex-wrap gap-1.5"
                aria-label={`Selected ${kind}`}
              >
                {ids.map((termId) => (
                  <li
                    key={termId}
                    className="inline-flex items-center gap-1 rounded border border-border-default bg-surface-2 py-1 pl-2 text-xs"
                  >
                    {taxonomyTerm(termId, vocabulary)?.name ?? termId}
                    {taxonomyTerm(termId, vocabulary)?.status !== "ACTIVE" && (
                      <span className="text-warning">
                        Retired or unavailable
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onChange(
                          toggleTaxonomySelection(selection, kind, termId),
                        )
                      }
                      aria-label={`Remove ${taxonomyTerm(termId, vocabulary)?.name ?? termId}`}
                      className="rounded p-1 text-foreground-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent-hover"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs leading-5 text-foreground-muted">
                No {kind} selected. Add from the catalogue or provider matches.
              </p>
            )}
            {kind === "keywords" &&
              selection.keywordEvidence.map((evidence) => (
                <p
                  key={evidence.keywordId}
                  className="mt-2 text-xs text-foreground-muted"
                >
                  {taxonomyTerm(evidence.keywordId, vocabulary)?.name}:{" "}
                  <a
                    href={evidence.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2"
                  >
                    classification source
                  </a>
                </p>
              ))}
          </section>
          <section
            aria-labelledby={`${id}-ai`}
            className="border-b border-border-subtle pb-4"
          >
            <h3 id={`${id}-ai`} className="mb-1.5 text-xs font-semibold">
              AI suggested {kind}
            </h3>
            {aiSuggestions ?? (
              <p className="text-xs leading-5 text-foreground-muted">
                AI suggestions are not configured for this taxonomy.
              </p>
            )}
          </section>
          <section aria-labelledby={`${id}-provider`}>
            <h3 id={`${id}-provider`} className="text-xs font-semibold">
              Provider {noun} matches
            </h3>
            <p className="mt-1 text-xs leading-5 text-foreground-muted">
              Label matches only. Review before adding.
            </p>
            {matches.length ? (
              <div className="mt-2">
                {matches.map(({ term, sources }) =>
                  item(
                    term,
                    sources
                      .map(
                        (source) =>
                          `${source.identity.provider}: ${source.name}`,
                      )
                      .join(" · "),
                  ),
                )}
              </div>
            ) : (
              <p className="mt-3 text-xs text-foreground-muted">
                No matching approved {kind}.
              </p>
            )}
          </section>
        </div>
        <section
          aria-labelledby={`${id}-catalogue`}
          className="@container min-w-0 rounded-md border border-border-default p-3.5"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 id={`${id}-catalogue`} className="text-xs font-semibold">
              TownHawll fixed{" "}
              {kind === "genres" ? "genres" : "discovery keywords"}
            </h3>
            <span className="text-xs tabular-nums text-foreground-muted">
              {terms.length}
            </span>
          </div>
          <TextField
            label={`Search ${kind}`}
            placeholder={`Search ${kind}…`}
            value={query}
            maxLength={100}
            onChange={(value) => {
              setQuery(value);
              setLimit(20);
            }}
          />
          <div className="mt-2" aria-live="polite">
            {!results.length && (
              <p className="py-5 text-xs text-foreground-muted">
                No {kind} match “{query}”. Try another name or alias.
              </p>
            )}
            {kind === "genres" ? (
              <div className="grid gap-x-4 @[28rem]:grid-cols-2">
                {visible.map((term) => item(term))}
              </div>
            ) : (
              KEYWORD_GROUPS.map((group) => {
                const entries = visible.filter(
                  (term) => term.group === group.id,
                );
                return entries.length ? (
                  <div key={group.id} className="mt-4">
                    <h4 className="border-b border-border-subtle pb-1.5 text-[11px] font-medium text-foreground-secondary">
                      {group.name}
                    </h4>
                    <div className="grid gap-x-4 @[28rem]:grid-cols-2">
                      {entries.map((term) => item(term))}
                    </div>
                  </div>
                ) : null;
              })
            )}
          </div>
          {results.length > limit && (
            <Button
              variant="secondary"
              className="mt-3 w-full"
              onClick={() => setLimit((value) => value + 20)}
            >
              Show more ({results.length - limit} remaining)
            </Button>
          )}
        </section>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-evidence`}
        className="m-auto max-h-[90dvh] w-[min(30rem,94vw)] overflow-y-auto rounded-lg border border-border-default bg-surface-1 p-5 text-foreground shadow-overlay backdrop:bg-black/70"
      >
        <h3 id={`${id}-evidence`} className="text-sm font-semibold">
          Add{" "}
          {pending ? taxonomyTerm(pending, vocabulary)?.name : "classification"}
        </h3>
        <p className="mb-4 mt-2 text-xs leading-5 text-foreground-muted">
          Use a source that explicitly classifies this work. Romance or
          friendship alone is insufficient.
        </p>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (pending !== "keywords:yaoi" && pending !== "keywords:yuri")
              return;
            const next = toggleTaxonomySelection(
              selection,
              "keywords",
              pending,
            );
            const parsed = canonicalTaxonomySchema.safeParse({
              ...next,
              keywordEvidence: [
                ...next.keywordEvidence,
                {
                  keywordId: pending,
                  sourceUrl: url,
                  note,
                  explicitlyClassified: explicit,
                },
              ],
            });
            if (!parsed.success) {
              setError(
                "Add an HTTPS source URL, a note of at least 10 characters and confirm the explicit classification.",
              );
              return;
            }
            onChange(parsed.data);
            dialog.current?.close();
          }}
        >
          <TextField
            label="Classification source URL"
            value={url}
            maxLength={2048}
            onChange={setUrl}
          />
          <TextField
            label="Source classification note"
            value={note}
            maxLength={500}
            onChange={setNote}
            multiline
          />
          <label className="flex items-start gap-2 text-xs leading-5">
            <Checkbox
              checked={explicit}
              onCheckedChange={(value) => setExplicit(value === true)}
            />
            This source explicitly classifies the work as{" "}
            {pending
              ? taxonomyTerm(pending, vocabulary)?.name
              : "this category"}
            .
          </label>
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button type="submit">Add keyword</Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
