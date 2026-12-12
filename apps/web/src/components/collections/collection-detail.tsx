"use client";

import { CommunityFeedback } from "@/components/account-health/community-feedback";

import { Badge, Button, Checkbox, Input, Select, cn } from "@townhawll/ui";
import { SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";

import { TitleCard, type CatalogueTitleItem } from "@/components/catalogue";
import {
  removeCollectionTitleAction,
  reorderCollectionTitlesAction,
} from "@/lib/collection-actions";
import { collectionKinds } from "@/lib/collection-ui";
import { AddCollectionTitles, ReorderCollection } from "./collection-order";

export interface CollectionTitleRow {
  item: CatalogueTitleItem;
  isAnime: boolean;
  addedAt: string;
  releaseKey: number | null;
  completed: boolean;
}

const kinds = [
  ...collectionKinds.slice(0, 2),
  { value: "screen", label: "Screen" },
  ...collectionKinds.slice(2),
];
const sorts = [
  { value: "order", label: "Collection order" },
  { value: "recent", label: "Recently added" },
  { value: "name", label: "Title name" },
  { value: "release", label: "Release date" },
] as const;

export function CollectionDetail({
  id,
  items,
  mayEdit,
  signedIn,
  children,
}: {
  id: string;
  items: CollectionTitleRow[];
  mayEdit: boolean;
  signedIn: boolean;
  children: React.ReactNode;
}) {
  const [kind, setKind] = useState<string>("all");
  const [sort, setSort] = useState<(typeof sorts)[number]["value"]>("order");
  const [query, setQuery] = useState("");
  const [fadeWatched, setFadeWatched] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [optimistic, setOptimistic] = useState<CollectionTitleRow[] | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(
    null,
  );

  const rows = optimistic ?? items;
  const search = query.trim().toLowerCase();
  const activeFilters =
    Number(Boolean(search)) +
    Number(kind !== "all") +
    Number(sort !== "order") +
    Number(fadeWatched);
  const shown = rows.filter(
    ({ item, isAnime }) =>
      (!search || item.title.toLowerCase().includes(search)) &&
      (kind === "all" ||
        (kind === "ANIME"
          ? isAnime
          : kind === "screen"
            ? item.kind !== "GAME"
            : item.kind === kind)),
  );
  if (sort === "recent")
    shown.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  if (sort === "name")
    shown.sort((a, b) => a.item.title.localeCompare(b.item.title));
  if (sort === "release")
    shown.sort((a, b) => (b.releaseKey ?? -1) - (a.releaseKey ?? -1));

  async function remove(titleId: string) {
    if (pending) return;
    setPending(true);
    setNotice(null);
    setOptimistic(rows.filter(({ item }) => item.id !== titleId));
    try {
      const response = await removeCollectionTitleAction(id, titleId);
      if (!response.ok) throw new Error(response.error);
      setNotice({ error: false, text: "Title removed." });
    } catch (failure) {
      setNotice({
        error: true,
        text:
          failure instanceof Error
            ? failure.message
            : "Could not remove the title.",
      });
    } finally {
      setOptimistic(null);
      setPending(false);
    }
  }

  async function saveOrder(ids: string[]) {
    const byId = new Map(rows.map((row) => [row.item.id, row]));
    setPending(true);
    setNotice(null);
    setOptimistic(
      ids.flatMap((titleId) => {
        const row = byId.get(titleId);
        return row ? [row] : [];
      }),
    );
    try {
      const response = await reorderCollectionTitlesAction(id, ids);
      if (!response.ok) throw new Error(response.error);
      setNotice({ error: false, text: "Order saved." });
    } finally {
      setOptimistic(null);
      setPending(false);
    }
  }

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-9">
      <aside
        aria-label="Filter titles"
        className="rounded-md border border-border-subtle lg:sticky lg:top-24 lg:rounded-none lg:border-0"
      >
        <Button
          variant="ghost"
          className="w-full justify-start lg:hidden"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <SlidersHorizontal aria-hidden="true" className="size-4" />
          Filter titles
          {activeFilters > 0 && (
            <Badge variant="neutral">{activeFilters}</Badge>
          )}
        </Button>
        <div
          className={cn(
            "space-y-4 p-3 lg:block lg:px-0 lg:pt-0",
            !filtersOpen && "hidden",
          )}
        >
          <h2 className="hidden text-sm font-semibold lg:block">
            Filter titles
          </h2>
          <Input
            aria-label="Search within collection"
            placeholder="Search this collection"
            value={query}
            maxLength={150}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div
            className="flex flex-wrap gap-1 lg:grid"
            role="group"
            aria-label="Title content type"
          >
            {kinds.map(({ value, label }) => (
              <Button
                key={value}
                size="sm"
                variant={kind === value ? "secondary" : "ghost"}
                aria-pressed={kind === value}
                className="justify-start"
                onClick={() => setKind(value)}
              >
                {value === "all" ? "All" : label}
              </Button>
            ))}
          </div>
          <Select
            aria-label="Sort titles"
            value={sort}
            options={sorts}
            onValueChange={setSort}
          />
          {signedIn && (
            <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground-secondary">
              <Checkbox
                checked={fadeWatched}
                onCheckedChange={(checked) => setFadeWatched(checked === true)}
              />
              Fade watched or completed
            </label>
          )}
          {activeFilters > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setQuery("");
                setKind("all");
                setSort("order");
                setFadeWatched(false);
              }}
            >
              Reset filters
            </Button>
          )}
        </div>
      </aside>
      <div className="min-w-0 space-y-6">
        {children}
        <section
          className="space-y-4 border-t border-border-subtle pt-5"
          aria-label="Collection titles"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-semibold">Titles</h2>
              <Badge variant="neutral">
                {shown.length}
                {shown.length !== rows.length ? ` of ${rows.length}` : ""}
              </Badge>
            </div>
            {mayEdit && (
              <div className="flex flex-wrap gap-2">
                <AddCollectionTitles
                  collectionId={id}
                  existing={items.map(({ item }) => item.id)}
                />
                <ReorderCollection
                  items={items.map(({ item }) => item)}
                  save={saveOrder}
                />
              </div>
            )}
          </div>
          {notice && (
            <p
              className={
                notice.error
                  ? "text-sm text-danger"
                  : "text-sm text-foreground-secondary"
              }
              role={notice.error ? "alert" : "status"}
            >
              <CommunityFeedback message={notice.text} />
            </p>
          )}
          {shown.length === 0 ? (
            <p className="rounded-md border border-dashed border-border-default p-8 text-center text-sm text-foreground-secondary">
              {rows.length
                ? "No titles match these filters."
                : "This collection has no titles yet."}
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-x-3 gap-y-5 min-[480px]:grid-cols-3 sm:gap-x-4 md:grid-cols-4 xl:grid-cols-5">
              {shown.map(({ item, completed }) => (
                <li key={item.id} className="relative min-w-0">
                  <TitleCard
                    item={item}
                    className={
                      fadeWatched && completed
                        ? "opacity-40 focus-within:opacity-100 hover:opacity-100"
                        : ""
                    }
                    titleLines={2}
                    sizes="(min-width: 1280px) 200px, (min-width: 768px) 25vw, (min-width: 480px) 33vw, 50vw"
                  />
                  {mayEdit && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="absolute top-1.5 right-1.5 size-8 bg-black/90 px-0"
                      disabled={pending}
                      aria-label={`Remove ${item.title}`}
                      onClick={() => {
                        void remove(item.id);
                      }}
                    >
                      <X aria-hidden="true" className="size-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
