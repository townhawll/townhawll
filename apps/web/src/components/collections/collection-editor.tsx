"use client";

import { Button, Input, Label, Select, cn } from "@townhawll/ui";
import { ImagePlus, Plus, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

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

const coverTypes = ["image/jpeg", "image/png", "image/webp"];
const coverMaxBytes = 5 * 1024 * 1024;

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
  const [preview, setPreview] = useState<string | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const coverTrigger = useRef<HTMLButtonElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const locked = useRef(false);
  const [saved, setSaved] = useState<{ id: string; slug: string } | null>(
    collection ?? null,
  );
  const [added, setAdded] = useState<string[]>([]);
  const coverUrl = cover ? preview : removeCover ? null : collection?.coverUrl;

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  function selectCover(file: File) {
    if (busy) return;
    if (
      !coverTypes.includes(file.type) &&
      (file.type || !/\.(jpe?g|png|webp)$/i.test(file.name))
    ) {
      setCoverError("Choose a JPEG, PNG or WebP image.");
      return;
    }
    if (!file.size || file.size > coverMaxBytes) {
      setCoverError(
        file.size
          ? "Choose an image no larger than 5 MB."
          : "The selected image is empty.",
      );
      return;
    }
    setCoverError(null);
    setCover(file);
    setPreview(URL.createObjectURL(file));
    setRemoveCover(false);
  }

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
      <div className="space-y-2">
        <p id={`${id}-cover-label`} className="text-sm font-medium">
          Cover{" "}
          <span className="font-normal text-foreground-secondary">
            (optional)
          </span>
        </p>
        <div
          role="group"
          aria-labelledby={`${id}-cover-label`}
          className="space-y-2"
        >
          <input
            id={`${id}-cover`}
            type="file"
            accept={coverTypes.join(",")}
            ref={fileInput}
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) selectCover(file);
            }}
          />
          <button
            ref={coverTrigger}
            type="button"
            disabled={Boolean(busy)}
            aria-labelledby={`${id}-cover-action`}
            aria-describedby={`${id}-cover-hint`}
            className={cn(
              "group flex min-h-32 w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong bg-surface-1 px-4 py-4 text-center transition-colors hover:border-foreground-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-default disabled:opacity-60 sm:min-h-36",
              dragging && "border-foreground-secondary bg-surface-hover",
            )}
            onClick={() => fileInput.current?.click()}
            onDragEnter={(event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              if (!busy && ++dragDepth.current === 1) setDragging(true);
            }}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = busy ? "none" : "copy";
            }}
            onDragLeave={() => {
              dragDepth.current = Math.max(0, dragDepth.current - 1);
              if (!dragDepth.current) setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              dragDepth.current = 0;
              setDragging(false);
              const file = event.dataTransfer.files[0];
              if (file) selectCover(file);
            }}
          >
            <ImagePlus
              aria-hidden="true"
              className="size-6 text-foreground-secondary"
            />
            <span className="text-sm text-foreground-secondary">
              {dragging ? "Drop your image here" : "Drag an image here, or "}
              <span
                id={`${id}-cover-action`}
                className={cn(
                  "font-semibold text-foreground underline underline-offset-4",
                  dragging && "sr-only",
                )}
              >
                {cover || coverUrl ? "replace image" : "choose image"}
              </span>
            </span>
            <span
              id={`${id}-cover-hint`}
              className="text-xs text-foreground-secondary"
            >
              JPEG, PNG or WebP · Up to 5 MB · 16:9 crop
            </span>
          </button>
          {(cover || coverUrl || removeCover) && (
            <div className="flex min-w-0 items-center gap-3 rounded-lg bg-surface-2 px-3 py-2">
              {!removeCover && (
                <CollectionCover src={coverUrl} className="w-16 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={cover?.name}>
                  {cover?.name ??
                    (removeCover
                      ? "Cover marked for removal"
                      : "Current cover")}
                </p>
                {cover && (
                  <p className="mt-0.5 text-xs text-foreground-secondary">
                    {cover.size >= 1024 * 1024
                      ? `${(cover.size / (1024 * 1024)).toFixed(1)} MB`
                      : `${Math.max(1, Math.round(cover.size / 1024))} KB`}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                variant="ghost"
                disabled={Boolean(busy)}
                className="size-8 shrink-0 px-0"
                aria-label={
                  cover
                    ? "Clear selection"
                    : removeCover
                      ? "Restore cover"
                      : "Remove cover"
                }
                title={
                  cover
                    ? "Clear selection"
                    : removeCover
                      ? "Restore cover"
                      : "Remove cover"
                }
                onClick={() => {
                  setCoverError(null);
                  setRemoveCover(
                    !cover && !removeCover && Boolean(collection?.coverUrl),
                  );
                  setCover(null);
                  setPreview(null);
                  coverTrigger.current?.focus();
                }}
              >
                {removeCover ? (
                  <Undo2 aria-hidden="true" className="size-4" />
                ) : (
                  <X aria-hidden="true" className="size-4" />
                )}
              </Button>
            </div>
          )}
        </div>
        {coverError && (
          <p role="alert" className="text-xs text-danger">
            {coverError}
          </p>
        )}
      </div>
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
          {notice}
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
