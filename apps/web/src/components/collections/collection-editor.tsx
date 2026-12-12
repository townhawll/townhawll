"use client";

import { CommunityFeedback } from "@/components/account-health/community-feedback";

import {
  Button,
  CollectionCoverPicker,
  Input,
  Label,
  Select,
} from "@townhawll/ui";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import type { CatalogueTitleItem } from "@/components/catalogue";
import {
  addCollectionTitlesAction,
  createCollectionAction,
  updateCollectionAction,
} from "@/lib/collection-actions";
import {
  collectionHref,
  collectionVisibilities,
  type CollectionVisibility,
} from "@/lib/collection-ui";
import { CollectionCover } from "./collection-cover";
import { CollectionDialog } from "./collection-dialog";
import { CollectionTitlePicker } from "./collection-title-picker";

interface EditableCollection {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  visibility: CollectionVisibility;
  coverUrl: string | null;
}

export function CollectionEditor({
  collection,
  initialTitleId,
  initialTitleName,
  onSaved,
  close,
}: {
  collection?: EditableCollection;
  initialTitleId?: string | undefined;
  initialTitleName?: string | undefined;
  onSaved?: (collectionId: string) => void;
  close: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [name, setName] = useState(collection?.name ?? "");
  const [description, setDescription] = useState(collection?.description ?? "");
  const [visibility, setVisibility] = useState<CollectionVisibility>(
    collection?.visibility ?? "PRIVATE",
  );
  const [picked, setPicked] = useState<CatalogueTitleItem[]>([]);
  const [cover, setCover] = useState<File | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const locked = useRef(false);
  const [saved, setSaved] = useState<{ id: string; slug: string } | null>(
    collection ?? null,
  );
  const [added, setAdded] = useState<string[]>([]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    locked.current = true;
    setBusy("Saving…");
    setNotice(null);
    let current = saved;
    try {
      const details = {
        name: name.trim(),
        description: description.trim() || null,
        visibility,
      };
      const response = current
        ? await updateCollectionAction({ id: current.id, ...details })
        : await createCollectionAction(details);
      if (!response.ok) throw new Error(response.error);
      current = response.data;
      setSaved(current);
      if (!collection) {
        const addedIds = new Set(added);
        const ids = [
          ...(initialTitleId ? [initialTitleId] : []),
          ...picked.map((item) => item.id),
        ].filter((titleId) => !addedIds.has(titleId));
        if (ids.length) {
          const result = await addCollectionTitlesAction(current.id, ids);
          if (!result.ok) throw new Error(result.error);
          setAdded([...added, ...ids]);
          setPicked([]);
        }
      }
      if (cover || removeCover) {
        setBusy(cover ? "Uploading cover…" : "Removing cover…");
        const body = new FormData();
        if (cover) body.set("image", cover);
        const result = await fetch(
          `/api/collections/${encodeURIComponent(current.id)}/cover`,
          cover ? { method: "POST", body } : { method: "DELETE" },
        );
        if (!result.ok) {
          const payload: unknown = await result.json().catch(() => null);
          throw new Error(
            payload &&
              typeof payload === "object" &&
              "error" in payload &&
              typeof payload.error === "string"
              ? payload.error
              : "Could not save the cover.",
          );
        }
      }
      close();
      if (onSaved) onSaved(current.id);
      else if (!collection) router.push(collectionHref(current.slug));
      else router.refresh();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not save the collection.",
      );
    } finally {
      locked.current = false;
      setBusy(null);
    }
  }

  return (
    <form
      aria-busy={Boolean(busy)}
      className="space-y-4"
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={100}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-description`}>
          Description{" "}
          <span className="font-normal text-foreground-secondary">
            (optional)
          </span>
        </Label>
        <textarea
          id={`${id}-description`}
          className="min-h-20 w-full rounded-md border border-border-default bg-surface-1 p-2.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-1"
          maxLength={2000}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-visibility`}>Visibility</Label>
        <Select
          id={`${id}-visibility`}
          options={collectionVisibilities}
          value={visibility}
          onValueChange={setVisibility}
        />
        <p className="text-xs text-foreground-secondary">
          {visibility === "UNLISTED"
            ? "Anyone with the link can view it."
            : visibility === "PRIVATE"
              ? "Only you can view it."
              : "Anyone can find and view it."}
        </p>
      </div>
      <CollectionCoverPicker
        cover={cover}
        currentCoverUrl={collection?.coverUrl}
        removeCover={removeCover}
        busy={Boolean(busy)}
        onSelect={(file) => {
          setCover(file);
          if (file) setRemoveCover(false);
        }}
        onToggleRemove={() => setRemoveCover((value) => !value)}
        renderPreview={(url) => <CollectionCover src={url} />}
      />
      {!collection && (
        <>
          {initialTitleName && (
            <p className="text-sm text-foreground-secondary">
              Includes {initialTitleName}.
            </p>
          )}
          <CollectionTitlePicker
            value={picked}
            onChange={setPicked}
            excluded={[...(initialTitleId ? [initialTitleId] : []), ...added]}
            limit={
              200 -
              new Set([...added, ...(initialTitleId ? [initialTitleId] : [])])
                .size
            }
          />
        </>
      )}
      {notice && (
        <p role="alert" className="text-sm text-danger">
          {saved && !collection && (
            <>
              Collection created.{" "}
              <Link className="underline" href={collectionHref(saved.slug)}>
                Open collection
              </Link>{" "}
              or retry here.{" "}
            </>
          )}
          <CommunityFeedback message={notice} />
        </p>
      )}
      <div className="sticky -bottom-4 z-10 -mx-5 flex flex-wrap justify-end gap-2 border-t border-border-subtle bg-background px-5 py-3 sm:-mx-6 sm:px-6">
        <Button variant="ghost" disabled={Boolean(busy)} onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={Boolean(busy) || !name.trim()}>
          {busy ?? (collection || saved ? "Save changes" : "Create collection")}
        </Button>
      </div>
    </form>
  );
}

export function OpenCollectionEditor({
  collection,
  trigger,
}: {
  collection?: EditableCollection;
  trigger?: ReactNode;
}) {
  return (
    <CollectionDialog
      title={collection ? "Edit collection" : "Create collection"}
      variant={collection ? "secondary" : "primary"}
      trigger={
        trigger ??
        (collection ? (
          "Edit collection"
        ) : (
          <>
            <Plus className="size-4" aria-hidden="true" />
            Create collection
          </>
        ))
      }
    >
      {(close) => (
        <CollectionEditor
          close={close}
          {...(collection ? { collection } : {})}
        />
      )}
    </CollectionDialog>
  );
}
