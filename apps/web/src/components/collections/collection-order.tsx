"use client";

import { CommunityFeedback } from "@/components/account-health/community-feedback";

import { Button, cn } from "@townhawll/ui";
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  ListOrdered,
  Plus,
} from "lucide-react";
import { useState } from "react";

import { TitleArtwork, type CatalogueTitleItem } from "@/components/catalogue";
import { addCollectionTitlesAction } from "@/lib/collection-actions";
import { CollectionDialog } from "./collection-dialog";
import { CollectionTitlePicker } from "./collection-title-picker";

export function AddCollectionTitles({
  collectionId,
  existing,
}: {
  collectionId: string;
  existing: string[];
}) {
  return (
    <CollectionDialog
      title="Add titles"
      trigger={
        <>
          <Plus className="size-4" aria-hidden="true" />
          Add titles
        </>
      }
    >
      {(close) => (
        <AddTitlesForm
          collectionId={collectionId}
          existing={existing}
          close={close}
        />
      )}
    </CollectionDialog>
  );
}

function AddTitlesForm({
  collectionId,
  existing,
  close,
}: {
  collectionId: string;
  existing: string[];
  close: () => void;
}) {
  const [items, setItems] = useState<CatalogueTitleItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  async function submit() {
    if (busy || !items.length) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await addCollectionTitlesAction(
        collectionId,
        items.map(({ id }) => id),
      );
      if (!result.ok) throw new Error(result.error);
      close();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not add the selected titles.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div aria-busy={busy} className="space-y-4">
      <CollectionTitlePicker
        value={items}
        onChange={setItems}
        excluded={existing}
        limit={Math.max(0, 200 - existing.length)}
      />
      {notice && (
        <p role="alert" className="text-sm text-danger">
          <CommunityFeedback message={notice} />
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={busy || !items.length}
          onClick={() => {
            void submit();
          }}
        >
          {busy ? "Adding…" : "Add selected titles"}
        </Button>
      </div>
    </div>
  );
}

export function ReorderCollection({
  items,
  save,
}: {
  items: CatalogueTitleItem[];
  save: (ids: string[]) => Promise<void>;
}) {
  if (items.length < 2) return null;
  return (
    <CollectionDialog
      title="Reorder titles"
      trigger={
        <>
          <ListOrdered className="size-4" aria-hidden="true" />
          Reorder
        </>
      }
    >
      {(close) => <OrderForm items={items} save={save} close={close} />}
    </CollectionDialog>
  );
}

function OrderForm({
  items,
  save,
  close,
}: {
  items: CatalogueTitleItem[];
  save: (ids: string[]) => Promise<void>;
  close: () => void;
}) {
  const [original] = useState(items);
  const [order, setOrder] = useState(items);
  const [dragging, setDragging] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = order.some((item, index) => item.id !== original[index]?.id);

  function move(id: string, to: number) {
    if (pending || to < 0 || to >= order.length) return;
    const from = order.findIndex((item) => item.id === id);
    const item = order[from];
    if (!item || from === to) return;
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, item);
    setOrder(next);
    setError(null);
  }

  async function submit() {
    if (pending || !dirty) return;
    setPending(true);
    try {
      await save(order.map(({ id }) => id));
      close();
    } catch (failure) {
      setOrder(original);
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not save the new order.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3" aria-busy={pending}>
      <p className="text-sm text-foreground-secondary">
        Drag titles or use the arrows to change the saved order.
      </p>
      <ol className="max-h-[50dvh] divide-y divide-border-subtle overflow-auto rounded-md border border-border-subtle">
        {order.map((item, index) => (
          <li
            key={item.id}
            draggable={!pending}
            className={cn(
              "flex cursor-grab items-center gap-2 px-2 py-1.5 active:cursor-grabbing",
              dragging === item.id && "opacity-50",
            )}
            onDragStart={(event) => {
              event.dataTransfer.setData("text/plain", item.id);
              event.dataTransfer.effectAllowed = "move";
              setDragging(item.id);
            }}
            onDragEnd={() => setDragging(null)}
            onDragOver={(event) => {
              if (dragging) event.preventDefault();
            }}
            onDrop={(event) => {
              if (!dragging) return;
              event.preventDefault();
              move(dragging, index);
              setDragging(null);
            }}
          >
            <GripVertical
              aria-hidden="true"
              className="size-4 shrink-0 text-foreground-muted"
            />
            <span className="w-7 shrink-0">
              <TitleArtwork
                alt=""
                kind={item.kind}
                src={item.artworkUrl}
                sizes="28px"
              />
            </span>
            <span className="min-w-0 flex-1 truncate text-sm">
              {item.title}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending || index === 0}
              aria-label={`Move ${item.title} up`}
              onClick={() => move(item.id, index - 1)}
            >
              <ArrowUp className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending || index === order.length - 1}
              aria-label={`Move ${item.title} down`}
              onClick={() => move(item.id, index + 1)}
            >
              <ArrowDown className="size-4" />
            </Button>
          </li>
        ))}
      </ol>
      {error && (
        <p role="alert" className="text-sm text-danger">
          <CommunityFeedback message={error} />
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={pending} onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={!dirty || pending}
          onClick={() => {
            void submit();
          }}
        >
          {pending ? "Saving order…" : "Save order"}
        </Button>
      </div>
    </div>
  );
}
