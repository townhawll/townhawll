"use client";

import { CommunityFeedback } from "@/components/account-health/community-feedback";

import { Button, Input, buttonVariants } from "@townhawll/ui";
import { Check, FolderPlus, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import {
  addCollectionTitlesAction,
  getTitleCollectionsAction,
  removeCollectionTitleAction,
} from "@/lib/collection-actions";
import { visibilityLabel } from "@/lib/collection-ui";
import { CollectionDialog } from "./collection-dialog";
import { CollectionEditor } from "./collection-editor";

type Membership = Extract<
  Awaited<ReturnType<typeof getTitleCollectionsAction>>,
  { ok: true }
>["data"][number];

export function CollectionMembership({
  titleId,
  titleName,
  loginHref,
  signedIn,
}: {
  titleId: string;
  titleName: string;
  loginHref: string;
  signedIn: boolean;
}) {
  const label = (
    <>
      <FolderPlus aria-hidden="true" className="size-4" />
      Add to Collection
    </>
  );
  if (!signedIn)
    return (
      <Link
        className={buttonVariants({ variant: "secondary" })}
        href={loginHref}
      >
        {label}
      </Link>
    );
  return (
    <CollectionDialog title="Add to Collection" trigger={label}>
      {(close) => (
        <MembershipDialog
          titleId={titleId}
          titleName={titleName}
          close={close}
        />
      )}
    </CollectionDialog>
  );
}

function MembershipDialog({
  titleId,
  titleName,
  close,
}: {
  titleId: string;
  titleName: string;
  close: () => void;
}) {
  const [items, setItems] = useState<Membership[] | null>(null);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void getTitleCollectionsAction(titleId)
      .then((result) => {
        if (!active) return;
        if (result.ok) setItems(result.data);
        else setNotice(result.error);
      })
      .catch(() => {
        if (active) setNotice("Could not load your collections.");
      });
    return () => {
      active = false;
    };
  }, [titleId, version]);
  const shown = items?.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  async function toggle(item: Membership) {
    if (busy) return;
    setBusy(item.id);
    setNotice(null);
    try {
      const result = item.containsTitle
        ? await removeCollectionTitleAction(item.id, titleId)
        : await addCollectionTitlesAction(item.id, [titleId]);
      if (!result.ok) throw new Error(result.error);
      setItems(
        (previous) =>
          previous?.map((entry) =>
            entry.id === item.id
              ? { ...entry, containsTitle: !entry.containsTitle }
              : entry,
          ) ?? null,
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not update this collection.",
      );
    } finally {
      setBusy(null);
    }
  }

  if (creating)
    return (
      <CollectionEditor
        close={() => setCreating(false)}
        initialTitleId={titleId}
        initialTitleName={titleName}
        onSaved={() => {
          setCreating(false);
          setNotice(null);
          setQuery("");
          setVersion((value) => value + 1);
        }}
      />
    );

  return (
    <div aria-busy={Boolean(busy)} className="space-y-3">
      <p className="truncate text-sm text-foreground-secondary">{titleName}</p>
      {items && items.length > 4 && (
        <Input
          aria-label="Search your collections"
          placeholder="Search your collections"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {!items && !notice && (
        <p role="status" className="text-sm text-foreground-secondary">
          Loading collections…
        </p>
      )}
      {notice && (
        <p role="alert" className="text-sm text-danger">
          <CommunityFeedback message={notice} />
        </p>
      )}
      {shown?.length === 0 && (
        <p className="py-3 text-sm text-foreground-secondary">
          {query
            ? "No matching collections."
            : "Create a collection to add this title."}
        </p>
      )}
      <ul className="max-h-64 divide-y divide-border-subtle overflow-auto">
        {shown?.map((item) => (
          <li
            className="flex items-center justify-between gap-3 py-2"
            key={item.id}
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{item.name}</p>
              <p className="text-xs text-foreground-secondary">
                {visibilityLabel(item.visibility)}
              </p>
            </div>
            <Button
              aria-label={`${item.containsTitle ? "Remove from" : "Add to"} ${item.name}`}
              aria-pressed={item.containsTitle}
              size="sm"
              variant="secondary"
              disabled={Boolean(busy)}
              onClick={() => {
                void toggle(item);
              }}
            >
              {item.containsTitle ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <Plus className="size-4" aria-hidden="true" />
              )}
              {item.containsTitle ? "Added" : "Add"}
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap justify-between gap-2 border-t border-border-subtle pt-3">
        <Button disabled={Boolean(busy)} onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" className="size-4" />
          Create new collection
        </Button>
        <Button disabled={Boolean(busy)} variant="ghost" onClick={close}>
          Done
        </Button>
      </div>
    </div>
  );
}
