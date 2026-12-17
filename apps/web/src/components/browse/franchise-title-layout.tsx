"use client";

import { Button, Checkbox, Input, Select, buttonVariants } from "@townhawll/ui";
import Link from "next/link";
import Form from "next/form";
import { useState, type ReactNode } from "react";
import {
  TitleDetailLayout,
  CollectionTitleKindButtons,
} from "@/components/collections/title-detail-layout";

const options = [
  { value: "order", label: "Franchise order" },
  { value: "release-asc", label: "Release date: oldest first" },
  { value: "release-desc", label: "Release date: newest first" },
  { value: "name", label: "Title name" },
] as const;

type Sort = (typeof options)[number]["value"];

export function FranchiseTitleLayout({
  path,
  initial,
  signedIn,
  children,
}: {
  path: string;
  initial: { query: string; kind: string; sort: Sort; hideCompleted: boolean };
  signedIn: boolean;
  children: ReactNode;
}) {
  const [kind, setKind] = useState(initial.kind);
  const [sort, setSort] = useState(initial.sort);
  const [hide, setHide] = useState(initial.hideCompleted);
  const activeFilters =
    Number(Boolean(initial.query)) +
    Number(initial.kind !== "all") +
    Number(initial.sort !== "order") +
    Number(initial.hideCompleted);

  return (
    <TitleDetailLayout
      activeFilters={activeFilters}
      filters={
        <Form action={path} className="space-y-4" scroll={false}>
          <Input
            type="search"
            name="q"
            aria-label="Search within franchise"
            placeholder="Search this franchise"
            defaultValue={initial.query}
            maxLength={150}
          />
          <input type="hidden" name="kind" value={kind} />
          <CollectionTitleKindButtons value={kind} onChange={setKind} />
          <Select
            name="sort"
            aria-label="Sort titles"
            value={sort}
            options={options}
            onValueChange={setSort}
          />
          {signedIn && (
            <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground-secondary">
              <Checkbox
                name="hide"
                value="1"
                checked={hide}
                onCheckedChange={(checked) => setHide(checked === true)}
              />
              Hide watched or completed
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="secondary">
              Apply filters
            </Button>
            {activeFilters > 0 && (
              <Link
                href={path}
                className={buttonVariants({ variant: "ghost", size: "sm" })}
              >
                Reset
              </Link>
            )}
          </div>
        </Form>
      }
    >
      {children}
    </TitleDetailLayout>
  );
}
