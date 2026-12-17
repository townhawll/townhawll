"use client";

import { Button, cn } from "@townhawll/ui";
import { Play, X } from "lucide-react";
import { useRef, useState } from "react";

import type { TitleDetailVideo } from "./title-detail-types";

const VIDEO_TYPE_LABELS: Readonly<Record<TitleDetailVideo["type"], string>> = {
  GAMEPLAY: "Gameplay",
  OTHER: "Video",
  TEASER: "Teaser",
  TRAILER: "Trailer",
};

function formatVideoLabel(video: TitleDetailVideo): string {
  const trimmed = video.name?.trim();
  if (trimmed) return trimmed;
  return VIDEO_TYPE_LABELS[video.type];
}

function withAutoplay(embedUrl: string): string {
  try {
    const url = new URL(embedUrl);
    url.searchParams.set("autoplay", "1");
    return url.toString();
  } catch {
    return embedUrl;
  }
}

export function TitleTrailerDialog({
  className,
  title,
  variant = "hero",
  videos,
}: {
  className?: string | undefined;
  title: string;
  variant?: "hero" | "button";
  videos: readonly TitleDetailVideo[];
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(
    videos[0]?.id ?? null,
  );

  if (videos.length === 0) return null;

  const activeVideo =
    videos.find((video) => video.id === activeId) ?? videos[0]!;
  const hasOnlyTeasers = videos.every((video) => video.type === "TEASER");
  const triggerLabel = hasOnlyTeasers ? "Watch teaser" : "Watch trailer";

  function openDialog() {
    setActiveId(videos[0]?.id ?? null);
    dialogRef.current?.showModal();
    setOpen(true);
  }

  return (
    <>
      {variant === "hero" ? (
        <button
          aria-label={triggerLabel}
          className={cn(
            "inline-flex size-12 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-black/55 text-white backdrop-blur-sm transition-transform duration-fast hover:scale-105 hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 sm:size-14",
            className,
          )}
          onClick={openDialog}
          title={triggerLabel}
          type="button"
        >
          <Play
            aria-hidden="true"
            className="ml-0.5 size-5 fill-current sm:size-6"
          />
        </button>
      ) : (
        <Button
          className={cn("w-full justify-center", className)}
          onClick={openDialog}
          size="md"
          type="button"
          variant="ghost"
        >
          <Play aria-hidden="true" className="size-4" />
          <span>{triggerLabel}</span>
        </Button>
      )}

      <dialog
        aria-label={`${title} ${formatVideoLabel(activeVideo)}`}
        className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none place-items-center overflow-y-auto bg-transparent p-4 text-white backdrop:bg-black/85 open:grid sm:p-6"
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        onClose={() => setOpen(false)}
        ref={dialogRef}
      >
        <div className="w-full max-w-4xl space-y-3 rounded-lg border border-border-default bg-surface-1 p-3 shadow-overlay sm:p-4">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground sm:text-base">
                {title}
              </p>
              <p className="truncate text-xs text-foreground-muted">
                {formatVideoLabel(activeVideo)}
              </p>
            </div>
            <button
              aria-label="Close video"
              className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-surface-2 text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground"
              onClick={() => dialogRef.current?.close()}
              type="button"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>

          <div className="aspect-video w-full overflow-hidden rounded-md bg-black">
            {open ? (
              <iframe
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                className="h-full w-full border-0"
                src={withAutoplay(activeVideo.embedUrl)}
                title={`${title} — ${formatVideoLabel(activeVideo)}`}
              />
            ) : null}
          </div>

          {videos.length > 1 ? (
            <div
              aria-label="Available videos"
              className="flex flex-wrap gap-2 pt-1"
              role="tablist"
            >
              {videos.map((video) => {
                const isSelected = video.id === activeVideo.id;
                return (
                  <button
                    aria-selected={isSelected}
                    className={cn(
                      "cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                      isSelected
                        ? "border-white/30 bg-white/15 text-white"
                        : "border-border-subtle bg-surface-2 text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                    )}
                    key={video.id}
                    onClick={() => setActiveId(video.id)}
                    role="tab"
                    type="button"
                  >
                    {formatVideoLabel(video)}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </dialog>
    </>
  );
}
