"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { EditorialArtwork } from "@townhawll/content/editorial-media";
import { EditorButton } from "./fields";

type ActiveImage = NonNullable<
  EditorialArtwork["items"][number]["activeImage"]
>;

export function artworkBytes(value?: number | null) {
  if (value == null) return "Size unavailable";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)} MB`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)} KB`;
  return `${value} B`;
}

export function artworkDimensions(
  width?: number | null,
  height?: number | null,
) {
  return width && height ? `${width} × ${height}` : "Dimensions unavailable";
}

export function artworkSizeChange(
  original: number | null | undefined,
  output: number,
) {
  if (!original) return null;
  const percentage = (100 * (original - output)) / original;
  if (!percentage) return "Same size";
  return `${Math.abs(percentage).toFixed(1)}% ${percentage > 0 ? "smaller" : "larger"}`;
}

const fit = { zoom: 1, x: 0, y: 0 };
const maxZoom = 8;
const panKeys = new Map<string, readonly [number, number]>([
  ["ArrowLeft", [-0.06, 0]],
  ["ArrowRight", [0.06, 0]],
  ["ArrowUp", [0, -0.06]],
  ["ArrowDown", [0, 0.06]],
]);

function boundedView(zoom: number, x: number, y: number) {
  const edge = (zoom - 1) / 2;
  const bound = (value: number) => Math.max(-edge, Math.min(edge, value));
  return { zoom, x: bound(x), y: bound(y) };
}

function ComparisonImage({
  title,
  url,
  width,
  height,
  view,
  onPan,
}: {
  title: string;
  url: string | null;
  width?: number | null | undefined;
  height?: number | null | undefined;
  view: typeof fit;
  onPan: (x: number, y: number) => void;
}) {
  const [status, setStatus] = useState<"loading" | "loaded" | "failed">(
    "loading",
  );
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const pannable = view.zoom > 1 && status === "loaded" && !!url;
  return (
    <div
      role="group"
      aria-label={`${title} viewport`}
      tabIndex={pannable ? 0 : undefined}
      className={`relative isolate h-[clamp(14rem,34dvh,24rem)] overflow-hidden rounded-md border border-border-subtle bg-surface-1 focus-visible:outline-2 focus-visible:outline-accent sm:h-[clamp(22rem,62dvh,54rem)] ${pannable ? "touch-none cursor-grab active:cursor-grabbing" : ""}`}
      onPointerDown={(event) => {
        if (!pannable || event.button !== 0 || drag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
        };
      }}
      onPointerMove={(event) => {
        const previous = drag.current;
        if (!pannable || previous?.id !== event.pointerId) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        onPan(
          (event.clientX - previous.x) / bounds.width,
          (event.clientY - previous.y) / bounds.height,
        );
        drag.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
        };
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onKeyDown={(event) => {
        if (!pannable) return;
        const offset = panKeys.get(event.key);
        if (!offset) return;
        event.preventDefault();
        onPan(...offset);
      }}
    >
      {url && status !== "failed" && (
        <Image
          src={url}
          alt={title}
          width={width ?? 1200}
          height={height ?? 800}
          unoptimized
          draggable={false}
          className="pointer-events-none h-full w-full select-none object-contain"
          style={{
            transform: `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.zoom})`,
          }}
          onLoad={() => setStatus("loaded")}
          onError={() => setStatus("failed")}
        />
      )}
      {(!url || status !== "loaded") && (
        <p
          role="status"
          className="absolute inset-0 grid place-items-center bg-surface-1 p-4 text-center text-sm text-foreground-muted"
        >
          {!url
            ? "Image unavailable"
            : status === "failed"
              ? "Image could not be loaded"
              : "Loading image…"}
        </p>
      )}
    </div>
  );
}

export function ArtworkQualityDialog({
  title,
  image,
  onClose,
}: {
  title: string;
  image: ActiveImage;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [type, setType] = useState(
    image.variants.find((variant) => variant.type === "MASTER")?.type ??
      image.variants[0]?.type,
  );
  const [view, setView] = useState(fit);
  const variant = image.variants.find((item) => item.type === type);
  const reduction = variant
    ? artworkSizeChange(image.sourceByteSize, variant.byteSize)
    : null;

  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
  }, []);

  function zoomBy(step: number) {
    setView((current) => {
      const zoom = Math.max(1, Math.min(maxZoom, current.zoom + step));
      const ratio = zoom / current.zoom;
      return boundedView(zoom, current.x * ratio, current.y * ratio);
    });
  }

  function pan(x: number, y: number) {
    setView((current) =>
      boundedView(current.zoom, current.x + x, current.y + y),
    );
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="artwork-quality-heading"
      onClose={onClose}
      className="m-auto max-h-[94dvh] w-[min(94vw,96rem)] max-w-none overflow-y-auto rounded-lg border border-border-default bg-surface-2 p-3 text-foreground shadow-overlay backdrop:bg-black/75 sm:p-5"
    >
      <header className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 id="artwork-quality-heading" className="font-semibold">
            Compare quality
          </h2>
          <p className="mt-0.5 text-xs text-foreground-muted">{title}</p>
        </div>
        <EditorButton variant="ghost" onClick={() => dialog.current?.close()}>
          Close
        </EditorButton>
      </header>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-y border-border-subtle py-2">
        {image.variants.length > 1 && (
          <div
            role="group"
            aria-label="Optimized variant"
            className="flex gap-1"
          >
            {image.variants.map(({ type: option }) => (
              <EditorButton
                key={option}
                variant={option === type ? "primary" : "secondary"}
                aria-pressed={option === type}
                onClick={() => setType(option)}
              >
                {option}
              </EditorButton>
            ))}
          </div>
        )}
        <div
          role="group"
          aria-label="Synchronized zoom"
          className="flex items-center gap-1"
        >
          <EditorButton
            variant="secondary"
            aria-label="Zoom out"
            disabled={view.zoom === 1}
            onClick={() => zoomBy(-0.5)}
          >
            −
          </EditorButton>
          <output
            className="min-w-20 px-2 text-center text-xs tabular-nums"
            aria-label="Zoom level"
          >
            {Math.round(view.zoom * 100)}% of fit
          </output>
          <EditorButton
            variant="secondary"
            aria-label="Zoom in"
            disabled={view.zoom === maxZoom}
            onClick={() => zoomBy(0.5)}
          >
            +
          </EditorButton>
          <EditorButton
            variant="ghost"
            disabled={view.zoom === 1}
            onClick={() => setView(fit)}
          >
            Reset
          </EditorButton>
        </div>
        <p className="text-xs text-foreground-muted">
          Zoom in, then drag either image or use the arrow keys to pan both.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <figure className="min-w-0 space-y-2">
          <figcaption>
            <h3 className="text-sm font-medium">Original provider image</h3>
            <p className="text-xs text-foreground-muted">
              {artworkDimensions(image.sourceWidth, image.sourceHeight)} ·{" "}
              {artworkBytes(image.sourceByteSize)}
            </p>
          </figcaption>
          <ComparisonImage
            key={image.originalUrl}
            title="Original provider image"
            url={image.originalUrl}
            width={image.sourceWidth}
            height={image.sourceHeight}
            view={view}
            onPan={pan}
          />
        </figure>
        <figure className="min-w-0 space-y-2">
          <figcaption>
            <h3 className="text-sm font-medium">
              Optimized R2 image{variant && ` · ${variant.type}`}
            </h3>
            <p className="text-xs text-foreground-muted">
              {artworkDimensions(variant?.width, variant?.height)} ·{" "}
              {artworkBytes(variant?.byteSize)}
              {reduction && ` · ${reduction}`}
            </p>
          </figcaption>
          <ComparisonImage
            key={variant?.type}
            title="Optimized R2 image"
            url={variant?.url ?? null}
            width={variant?.width}
            height={variant?.height}
            view={view}
            onPan={pan}
          />
        </figure>
      </div>
    </dialog>
  );
}
