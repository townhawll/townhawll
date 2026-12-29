import type { ReactNode } from "react";
import { PreviewImage } from "../content-import/preview-image";
import { EditorButton } from "./fields";

export function ArtworkGrid({
  hero,
  children,
}: {
  hero: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="grid items-start gap-3"
      style={{
        gridTemplateColumns: hero
          ? "repeat(auto-fill, minmax(min(100%, 200px), 260px))"
          : "repeat(auto-fill, minmax(min(100%, 112px), 144px))",
      }}
    >
      {children}
    </div>
  );
}

export function ArtworkChoiceCard({
  hero,
  selected,
  disabled,
  src,
  title,
  inspectLabel,
  metadata,
  note,
  actionLabel,
  onInspect,
  onSelect,
}: {
  hero: boolean;
  selected: boolean;
  disabled?: boolean;
  src: string | null;
  title: string;
  inspectLabel: string;
  metadata: string;
  note?: string | undefined;
  actionLabel: string;
  onInspect: () => void;
  onSelect: () => void;
}) {
  return (
    <div
      className={`min-w-0 overflow-hidden rounded-md border ${selected ? "border-accent bg-accent-muted" : "border-border-default"}`}
    >
      <button
        type="button"
        aria-label={inspectLabel}
        className="block w-full cursor-zoom-in rounded"
        onClick={onInspect}
      >
        <PreviewImage className="w-full" hero={hero} src={src} title={title} />
      </button>
      <p className="mt-2 px-2 text-[11px] text-foreground-muted">{metadata}</p>
      {note && (
        <p className="mt-1 px-2 text-[10px] text-foreground-secondary">
          {note}
        </p>
      )}
      <EditorButton
        aria-pressed={selected}
        className="mt-2 h-7 w-full rounded-none border-x-0 border-b-0 text-xs max-sm:min-h-9"
        size="sm"
        variant={selected ? "primary" : "secondary"}
        disabled={disabled}
        onClick={onSelect}
      >
        {actionLabel}
      </EditorButton>
    </div>
  );
}
