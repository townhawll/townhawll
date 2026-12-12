"use client";

import { CommunityFeedback } from "@/components/account-health/community-feedback";

import type { CollectionCard } from "@townhawll/content/collection-discovery";
import { Button, buttonVariants } from "@townhawll/ui";
import { Bookmark, Ellipsis, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  deleteCollectionAction,
  toggleCollectionBookmarkAction,
} from "@/lib/collection-actions";
import { collectionHref } from "@/lib/collection-ui";
import { CollectionDialog } from "./collection-dialog";
import { OpenCollectionEditor } from "./collection-editor";

export function DeleteCollection({
  id,
  name,
  leave = false,
}: {
  id: string;
  name: string;
  leave?: boolean;
}) {
  return (
    <CollectionDialog
      title="Delete collection?"
      variant="ghost"
      trigger={
        <>
          <Trash2 className="size-4" aria-hidden="true" />
          Delete collection
        </>
      }
    >
      {(close) => (
        <DeleteConfirmation id={id} name={name} leave={leave} close={close} />
      )}
    </CollectionDialog>
  );
}

function DeleteConfirmation({
  id,
  name,
  leave,
  close,
}: {
  id: string;
  name: string;
  leave: boolean;
  close: () => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const response = await deleteCollectionAction(id);
      if (!response.ok) throw new Error(response.error);
      close();
      if (leave) router.replace("/collections/my-collections");
      else router.refresh();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not delete collection.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div aria-busy={pending} className="space-y-4">
      <p className="text-sm text-foreground-secondary">
        Delete “{name}”? It will disappear from your collections and any saved
        lists.
      </p>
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
          variant="destructive"
          disabled={pending}
          onClick={() => {
            void remove();
          }}
        >
          {pending ? "Deleting…" : "Delete collection"}
        </Button>
      </div>
    </div>
  );
}

export function CollectionCardMenu({
  collection,
}: {
  collection: CollectionCard;
}) {
  return (
    <details className="group">
      <summary
        aria-label={`Manage ${collection.name}`}
        className="flex size-8 cursor-pointer list-none items-center justify-center rounded-md border border-border-default bg-black/90 focus-visible:outline-2 [&::-webkit-details-marker]:hidden"
      >
        <Ellipsis className="size-4" aria-hidden="true" />
      </summary>
      <div className="absolute top-9 right-0 z-10 flex min-w-36 flex-col items-stretch gap-1 rounded-md border border-border-default bg-background p-1.5">
        <Link
          className={buttonVariants({ size: "sm", variant: "ghost" })}
          href={collectionHref(collection.slug)}
        >
          Open collection
        </Link>
        <OpenCollectionEditor collection={collection} />
        <DeleteCollection id={collection.id} name={collection.name} />
      </div>
    </details>
  );
}

export function SavedCollectionButton({
  id,
  name,
}: {
  id: string;
  name: string;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(true);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    if (!saved) return;
    setSaved(false);
    setError(null);
    try {
      const response = await toggleCollectionBookmarkAction(id, false);
      if (!response.ok) throw new Error(response.error);
      router.refresh();
    } catch (failure) {
      setSaved(true);
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not remove the bookmark.",
      );
    }
  }
  return (
    <>
      <Button
        aria-label={`Unbookmark ${name}`}
        aria-pressed={saved}
        size="sm"
        variant="secondary"
        disabled={!saved}
        onClick={() => {
          void remove();
        }}
      >
        <Bookmark
          className={saved ? "size-4 fill-current" : "size-4"}
          aria-hidden="true"
        />
      </Button>
      {error && (
        <p
          role="alert"
          className="absolute top-9 right-0 z-10 w-44 rounded border border-border-default bg-background p-2 text-xs text-danger"
        >
          <CommunityFeedback message={error} />
        </p>
      )}
    </>
  );
}
