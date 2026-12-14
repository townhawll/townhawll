"use client";

import { useEffect, useId, useState } from "react";
import { Button, Input, Label } from "@townhawll/ui";
import { Search, X } from "lucide-react";
import {
  gameChildrenEndpoint,
  gameContentRequest,
} from "./game-content-client";

type Option = { id: string; name: string };
type LookupKind = "parent" | "version" | "expansion" | "addOn" | "platform";

export function GameContentPicker({
  kind,
  label,
  parentTitleId,
  ids,
  onChange,
  single = false,
  disabled = false,
}: {
  kind: LookupKind;
  label: string;
  parentTitleId?: string | undefined;
  ids: readonly string[];
  onChange: (ids: string[]) => void;
  single?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{
    query: string;
    items: Option[];
    error?: true;
  }>();
  const [labels, setLabels] = useState<Record<string, string>>({});
  const selectedKey = ids.join(",");
  const search = query.trim();
  useEffect(() => {
    if (!selectedKey) return;
    const abort = new AbortController();
    gameContentRequest<Option[]>(
      gameChildrenEndpoint,
      {
        action: "lookup",
        input: { kind, parentTitleId, ids: selectedKey.split(",") },
      },
      abort.signal,
    )
      .then((rows) => {
        if (!abort.signal.aborted)
          setLabels((previous) => ({
            ...previous,
            ...Object.fromEntries(rows.map((row) => [row.id, row.name])),
          }));
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [kind, parentTitleId, selectedKey]);
  useEffect(() => {
    if (!search || disabled) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      gameContentRequest<Option[]>(
        gameChildrenEndpoint,
        { action: "lookup", input: { kind, parentTitleId, query: search } },
        abort.signal,
      )
        .then((items) => {
          if (!abort.signal.aborted) setResults({ query: search, items });
        })
        .catch(() => {
          if (!abort.signal.aborted)
            setResults({ query: search, items: [], error: true });
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [search, kind, parentTitleId, disabled]);
  const visibleResults = results?.query === search ? results : undefined;
  const choices = visibleResults?.items.filter((row) => !ids.includes(row.id));
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {ids.length > 0 && (
        <ul
          aria-label={`Selected ${label.toLowerCase()}`}
          className="flex flex-wrap gap-1"
        >
          {ids.map((item) => (
            <li
              key={item}
              className="flex max-w-full items-center gap-1 rounded-md bg-surface-2 px-2 text-sm"
            >
              <span className="truncate">{labels[item] ?? item}</span>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                disabled={disabled}
                aria-label={`Remove ${labels[item] ?? item}`}
                onClick={() => onChange(ids.filter((saved) => saved !== item))}
              >
                <X className="size-3.5" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-3 size-4 text-foreground-muted"
          aria-hidden
        />
        <Input
          id={id}
          className="pl-9"
          disabled={disabled}
          value={query}
          maxLength={120}
          placeholder="Search by name"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {search &&
        !disabled &&
        (choices?.length ? (
          <ul className="max-h-44 overflow-auto rounded-md border border-border-default p-1">
            {choices.map(({ id: item, name }) => (
              <li key={item}>
                <button
                  type="button"
                  className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
                  onClick={() => {
                    setLabels((previous) => ({ ...previous, [item]: name }));
                    onChange(single ? [item] : [...ids, item]);
                    setQuery("");
                  }}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p role="status" className="text-xs text-foreground-secondary">
            {visibleResults?.error
              ? "Search failed. Change the query to try again."
              : visibleResults
                ? "No matching items."
                : "Searching…"}
          </p>
        ))}
    </div>
  );
}
