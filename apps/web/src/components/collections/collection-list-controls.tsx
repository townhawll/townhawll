"use client";

import { Button, Input, Select } from "@townhawll/ui";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  collectionKinds,
  collectionSorts,
  collectionSources,
} from "@/lib/collection-ui";

export function CollectionListControls({
  base,
  query,
  selectedKind = "all",
  selectedSort = "created",
  selectedSource,
  tab,
  showFilters = true,
}: {
  base: string;
  query: string;
  selectedKind?: (typeof collectionKinds)[number]["value"];
  selectedSort?: (typeof collectionSorts)[number]["value"];
  selectedSource?: (typeof collectionSources)[number]["value"];
  tab?: string;
  showFilters?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState(query);

  function navigate(kind: string, sort: string, source = selectedSource) {
    const params = new URLSearchParams();
    if (tab) params.set("tab", tab);
    if (text.trim()) params.set("q", text.trim());
    if (kind !== "all") params.set("kind", kind);
    if (source && source !== "all") params.set("source", source);
    if (sort !== "created") params.set("sort", sort);
    const suffix = params.toString();
    startTransition(() => router.push(suffix ? `${base}?${suffix}` : base));
  }

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        navigate(selectedKind, selectedSort);
      }}
    >
      <div className="relative min-w-40 flex-1 sm:max-w-sm">
        <Search
          className="pointer-events-none absolute top-2.5 left-3 size-4 text-foreground-muted"
          aria-hidden="true"
        />
        <Input
          className="pl-9"
          aria-label="Search collections"
          placeholder="Search collections"
          value={text}
          maxLength={150}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <Button size="sm" variant="secondary" type="submit" disabled={pending}>
        Search
      </Button>
      {selectedSource && (
        <Select
          className="w-auto"
          aria-label="Collection source"
          options={collectionSources}
          value={selectedSource}
          disabled={pending}
          onValueChange={(source) =>
            navigate(selectedKind, selectedSort, source)
          }
        />
      )}
      {showFilters && (
        <>
          <Select
            className="w-auto min-w-[7.25rem]"
            aria-label="Collection content type"
            options={collectionKinds}
            value={selectedKind}
            disabled={pending}
            onValueChange={(kind) => navigate(kind, selectedSort)}
          />
          <Select
            className="w-auto min-w-32"
            aria-label="Collection sort"
            options={collectionSorts}
            value={selectedSort}
            disabled={pending}
            onValueChange={(sort) => navigate(selectedKind, sort)}
          />
        </>
      )}
    </form>
  );
}
