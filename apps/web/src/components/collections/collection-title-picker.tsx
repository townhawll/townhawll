"use client";

import { Button, Input } from "@townhawll/ui";
import { Check, Plus, Search, X } from "lucide-react";
import { useEffect, useState } from "react";

import {
  formatCatalogueMetaParts,
  TitleArtwork,
  type CatalogueTitleItem,
} from "@/components/catalogue";
import { findCollectionTitlesAction } from "@/lib/collection-actions";

export function CollectionTitlePicker({
  value,
  onChange,
  limit,
  excluded = [],
}: {
  value: CatalogueTitleItem[];
  onChange: (items: CatalogueTitleItem[]) => void;
  limit: number;
  excluded?: readonly string[];
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{
    term: string;
    items: CatalogueTitleItem[];
    error?: string;
  } | null>(null);
  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void findCollectionTitlesAction(term)
        .then((response) => {
          if (cancelled) return;
          setResult(
            response.ok
              ? { term, items: response.data }
              : { term, items: [], error: response.error },
          );
        })
        .catch(() => {
          if (!cancelled)
            setResult({
              term,
              items: [],
              error: "Title search is unavailable.",
            });
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [term]);
  const visible = result?.term === term ? result : null;
  const options =
    visible?.items.filter((item) => !excluded.includes(item.id)) ?? [];

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap justify-between gap-2 text-xs">
        <span className="font-medium">Titles</span>
        <span className="text-foreground-secondary" aria-live="polite">
          {value.length} of {limit} selected
        </span>
      </div>
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-2.5 left-3 size-4 text-foreground-muted"
        />
        <Input
          aria-label="Search catalogue titles"
          placeholder="Search games, movies and shows"
          className="pl-9"
          maxLength={150}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
      </div>
      {value.length > 0 && (
        <div className="flex max-h-24 flex-wrap gap-1 overflow-auto">
          {value.map((item) => (
            <Button
              key={item.id}
              size="sm"
              variant="secondary"
              onClick={() => onChange(value.filter(({ id }) => id !== item.id))}
            >
              <span className="max-w-36 truncate">{item.title}</span>
              <X className="size-3" aria-hidden="true" />
            </Button>
          ))}
        </div>
      )}
      {term.length >= 2 && (
        <div className="max-h-52 divide-y divide-border-subtle overflow-auto rounded-md border border-border-subtle">
          {!visible && (
            <p role="status" className="p-3 text-sm text-foreground-secondary">
              Searching…
            </p>
          )}
          {visible?.error && (
            <p role="alert" className="p-3 text-sm text-danger">
              {visible.error}
            </p>
          )}
          {visible && !visible.error && options.length === 0 && (
            <p className="p-3 text-sm text-foreground-secondary">
              No available titles match.
            </p>
          )}
          {options.map((item) => {
            const selected = value.some(({ id }) => id === item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                disabled={!selected && value.length >= limit}
                className="flex w-full cursor-pointer items-center gap-3 px-2 py-1.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() =>
                  onChange(
                    selected
                      ? value.filter(({ id }) => id !== item.id)
                      : [...value, item],
                  )
                }
              >
                <span className="w-8 shrink-0">
                  <TitleArtwork
                    alt=""
                    kind={item.kind}
                    src={item.artworkUrl}
                    sizes="32px"
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {item.title}
                  </span>
                  <span className="block text-xs text-foreground-secondary">
                    {formatCatalogueMetaParts(item, { showKind: true }).join(
                      " · ",
                    )}
                  </span>
                </span>
                {selected ? (
                  <Check aria-hidden="true" className="size-4" />
                ) : (
                  <Plus aria-hidden="true" className="size-4" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
