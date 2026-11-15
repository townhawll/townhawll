"use client";
import { useId, useState, type RefObject } from "react";
import { Play, X } from "lucide-react";
import { parseEditorialVideoUrl } from "@townhawll/content/editorial";
import { EditorButton as Button, TextField, SelectField } from "./fields";
import { VideoPreview } from "./video-preview";

export type VideoReference = NonNullable<
  ReturnType<typeof parseEditorialVideoUrl>
>;
export type VideoType = "TRAILER" | "TEASER" | "GAMEPLAY" | "OTHER";

export function AddVideoDialog({
  dialogRef,
  types,
  onAdd,
}: Readonly<{
  dialogRef: RefObject<HTMLDialogElement | null>;
  types: readonly VideoType[];
  onAdd: (
    reference: VideoReference,
    label: string,
    type: VideoType,
  ) => string | null;
}>) {
  const id = useId();
  const [url, setUrl] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [label, setLabel] = useState("Trailer");
  const [type, setType] = useState<VideoType>("TRAILER");
  const [error, setError] = useState<string | null>(null);
  const reference = previewUrl === url ? parseEditorialVideoUrl(url) : null;
  function close() {
    dialogRef.current?.close();
  }
  function reset() {
    setPreviewUrl(null);
    setUrl("");
    setLabel("Trailer");
    setType("TRAILER");
    setError(null);
  }
  function preview() {
    if (!parseEditorialVideoUrl(url)) {
      setError("Enter a valid HTTPS YouTube or Vimeo video link.");
      return;
    }
    setError(null);
    setPreviewUrl(url);
  }
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={id}
      onClose={reset}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      className="m-auto max-h-[90dvh] w-[min(36rem,94vw)] overflow-y-auto rounded-lg border border-border-default bg-surface-1 p-4 text-foreground shadow-overlay backdrop:bg-black/70 sm:p-5"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={id} className="text-sm font-semibold">
          Add video
        </h2>
        <Button variant="ghost" aria-label="Close add video" onClick={close}>
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!reference) {
            preview();
            return;
          }
          if (!label.trim()) {
            setError("Add a label for this video.");
            return;
          }
          const failure = onAdd(reference, label, type);
          if (failure) setError(failure);
          else close();
        }}
      >
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              label="Video URL"
              placeholder="Paste a YouTube or Vimeo link"
              value={url}
              maxLength={2048}
              invalid={!!error && !reference}
              onChange={(value) => {
                setUrl(value);
                setPreviewUrl(null);
                setError(null);
              }}
            />
          </div>
          <Button variant="secondary" onClick={preview}>
            <Play className="size-3.5" aria-hidden="true" />
            Preview
          </Button>
        </div>
        {reference && <VideoPreview video={{ ...reference, name: label }} />}
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
          <TextField
            label="Label"
            value={label}
            placeholder="Official trailer"
            maxLength={200}
            onChange={setLabel}
          />
          <SelectField
            label="Video category"
            value={type}
            options={types}
            onChange={(value) => {
              if (label === type[0] + type.slice(1).toLowerCase())
                setLabel(value[0] + value.slice(1).toLowerCase());
              setType(value);
            }}
          />
        </div>
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-border-subtle pt-3">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={!reference || !label.trim()}>
            Add video
          </Button>
        </div>
      </form>
    </dialog>
  );
}
