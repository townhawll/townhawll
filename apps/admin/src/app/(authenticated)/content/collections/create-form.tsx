"use client";

import { Button, CollectionCoverPicker, Input } from "@townhawll/ui";
import { Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { createEditorialCollection } from "./actions";
import { changeEditorialCover } from "./cover-upload";
import { EditorialCover, editorialCollectionsPath } from "./shared";

export function CreateEditorialCollection() {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState("");
  const [draftId, setDraftId] = useState<string | null>(null);
  const [cover, setCover] = useState<File | null>(null);
  const [pickerVersion, setPickerVersion] = useState(0);
  const [pending, start] = useTransition();
  const router = useRouter();
  const draftPath = draftId ? `${editorialCollectionsPath}/${draftId}` : null;

  function reset() {
    form.current?.reset();
    setCover(null);
    setError("");
    setDraftId(null);
    setPickerVersion((version) => version + 1);
  }

  function submit(data: FormData) {
    setError("");
    start(async () => {
      try {
        const result = draftId
          ? { id: draftId }
          : await createEditorialCollection(data);
        if (!result.id) {
          setError(result.error ?? "Unable to create the draft. Try again.");
          return;
        }
        setDraftId(result.id);
        if (cover) {
          const uploadError = await changeEditorialCover(result.id, cover);
          if (uploadError) {
            setError(`Draft created. ${uploadError}`);
            return;
          }
        }
        router.replace(`${editorialCollectionsPath}/${result.id}`);
      } catch {
        setError("Unable to finish saving. Try again.");
      }
    });
  }

  return (
    <>
      <Button onClick={() => dialog.current?.showModal()}>
        <Plus aria-hidden="true" className="size-4" />
        Create collection
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby="create-editorial-collection-title"
        onClose={reset}
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
        className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[90dvh] w-full max-w-xl overflow-hidden rounded-t-xl border border-border-default bg-background p-0 text-foreground backdrop:bg-black/65 sm:inset-0 sm:m-auto sm:w-[calc(100%-2rem)] sm:rounded-xl"
      >
        <form
          ref={form}
          aria-busy={pending}
          className="flex max-h-[90dvh] flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            submit(new FormData(event.currentTarget));
          }}
        >
          <div className="flex shrink-0 items-center justify-between gap-4 border-b border-border-subtle px-5 py-3 sm:px-6">
            <h2
              id="create-editorial-collection-title"
              className="text-lg font-semibold"
            >
              Create editorial collection
            </h2>
            <Button
              type="button"
              aria-label="Close dialog"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => dialog.current?.close()}
            >
              <X aria-hidden="true" className="size-4" />
            </Button>
          </div>

          <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 [scrollbar-color:var(--color-border-default)_transparent] [scrollbar-width:thin] sm:px-6">
            <label className="grid gap-1.5 text-sm">
              Name
              <Input
                name="name"
                required
                maxLength={100}
                readOnly={Boolean(draftId) || pending}
              />
            </label>
            <label className="grid gap-1.5 text-sm">
              Description (optional)
              <textarea
                name="description"
                maxLength={2000}
                rows={3}
                readOnly={Boolean(draftId) || pending}
                className="rounded-md border border-border-default bg-background p-2 focus-visible:border-accent focus-visible:outline-none"
              />
            </label>

            <CollectionCoverPicker
              key={pickerVersion}
              label="Custom cover"
              cover={cover}
              busy={pending}
              onSelect={setCover}
              renderPreview={(url) => <EditorialCover src={url} />}
            />

            {error && (
              <p role="alert" className="text-sm text-foreground">
                {error}
              </p>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border-subtle px-5 py-3 sm:px-6">
            {draftPath && error && (
              <Link
                href={`${draftPath}#custom-cover`}
                className="mr-auto text-sm underline"
              >
                Open draft
              </Link>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || (Boolean(draftId) && !cover)}
            >
              {pending
                ? "Saving…"
                : draftId
                  ? "Retry cover upload"
                  : "Create draft"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
