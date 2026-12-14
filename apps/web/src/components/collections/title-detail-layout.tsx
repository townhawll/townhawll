"use client";

import { Badge, Button, cn } from "@townhawll/ui";
import { SlidersHorizontal } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { collectionKinds } from "@/lib/collection-ui";

export const collectionTitleKinds = [
  ...collectionKinds.slice(0, 2),
  { value: "screen", label: "Screen" },
  ...collectionKinds.slice(2),
];

export function CollectionTitleKindButtons({
  value,
  onChange,
}: {
  value: string;
  onChange: (kind: string) => void;
}) {
  return (
    <div
      className="flex flex-wrap gap-1 lg:grid"
      role="group"
      aria-label="Title content type"
    >
      {collectionTitleKinds.map(({ value: kind, label }) => (
        <Button
          key={kind}
          type="button"
          size="sm"
          variant={value === kind ? "secondary" : "ghost"}
          aria-pressed={value === kind}
          className="justify-start"
          onClick={() => onChange(kind)}
        >
          {kind === "all" ? "All" : label}
        </Button>
      ))}
    </div>
  );
}

export function TitleDetailLayout({
  filters,
  activeFilters,
  children,
}: {
  filters: ReactNode;
  activeFilters: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-9">
      <aside
        aria-label="Filter titles"
        className="rounded-md border border-border-subtle lg:sticky lg:top-24 lg:rounded-none lg:border-0"
      >
        <Button
          variant="ghost"
          className="w-full justify-start lg:hidden"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <SlidersHorizontal aria-hidden="true" className="size-4" />
          Filter titles
          {activeFilters > 0 && (
            <Badge variant="neutral">{activeFilters}</Badge>
          )}
        </Button>
        <div
          id={id}
          className={cn(
            "space-y-4 p-3 lg:block lg:px-0 lg:pt-0",
            !open && "hidden",
          )}
        >
          <h2 className="hidden text-sm font-semibold lg:block">
            Filter titles
          </h2>
          {filters}
        </div>
      </aside>
      <div className="min-w-0 space-y-6">{children}</div>
    </div>
  );
}
