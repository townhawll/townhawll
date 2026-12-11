"use client";

import { ImagePlus, Undo2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { cn } from "../lib/cn";
import { Button } from "./button";

const coverTypes = ["image/jpeg", "image/png", "image/webp"];
const maxBytes = 5 * 1024 * 1024;

export function CollectionCoverPicker({
  label = "Cover",
  optional = true,
  labelClassName,
  cover,
  currentCoverUrl,
  removeCover = false,
  busy = false,
  onSelect,
  onToggleRemove,
  renderPreview,
}: {
  label?: string;
  optional?: boolean;
  labelClassName?: string;
  cover: File | null;
  currentCoverUrl?: string | null | undefined;
  removeCover?: boolean;
  busy?: boolean;
  onSelect: (file: File | null) => void;
  onToggleRemove?: () => void;
  renderPreview: (src: string | null) => ReactNode;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const coverTrigger = useRef<HTMLButtonElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const coverUrl = cover
    ? preview
    : removeCover
      ? null
      : (currentCoverUrl ?? null);

  useEffect(() => {
    if (cover && preview) return () => URL.revokeObjectURL(preview);
  }, [cover, preview]);

  function selectCover(file: File) {
    if (busy) return;
    if (
      !coverTypes.includes(file.type) &&
      (file.type || !/\.(jpe?g|png|webp)$/i.test(file.name))
    ) {
      setCoverError("Choose a JPEG, PNG or WebP image.");
      return;
    }
    if (!file.size || file.size > maxBytes) {
      setCoverError(
        file.size
          ? "Choose an image no larger than 5 MB."
          : "The selected image is empty.",
      );
      return;
    }
    setCoverError(null);
    onSelect(file);
    setPreview(URL.createObjectURL(file));
  }

  return (
    <div className="space-y-2">
      <p
        id={`${id}-cover-label`}
        className={cn("text-sm font-medium", labelClassName)}
      >
        {label}
        {optional && (
          <>
            {" "}
            <span className="font-normal text-foreground-secondary">
              (optional)
            </span>
          </>
        )}
      </p>
      <div
        role="group"
        aria-labelledby={`${id}-cover-label`}
        className="space-y-2"
      >
        <input
          id={`${id}-cover`}
          type="file"
          aria-label={label}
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
              <div className="w-16 shrink-0" aria-hidden="true">
                {renderPreview(coverUrl)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium" title={cover?.name}>
                {cover?.name ??
                  (removeCover ? "Cover marked for removal" : "Current cover")}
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
                if (cover) {
                  onSelect(null);
                  setPreview(null);
                } else {
                  onToggleRemove?.();
                }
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
  );
}
