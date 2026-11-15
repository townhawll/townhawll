"use client";
import { useMemo, useRef, useState } from "react";
import { Checkbox } from "@townhawll/ui";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import {
  editorialMediaOptions,
  selectEditorialMedia,
  values,
} from "@townhawll/content/editorial";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import type { EditorialMediaOption } from "@townhawll/content/editorial";
import { VideoEditor } from "./video-editor";
import { PreviewImage } from "../content-import/preview-image";
import {
  EditorButton as Button,
  SectionHeading,
  type SectionProps,
} from "./fields";

export function MediaSection({
  document,
  candidate,
  edits,
  onChange,
}: SectionProps) {
  const options = useMemo(
    () => editorialMediaOptions(document.source),
    [document.source],
  );
  const [purpose, setPurpose] =
      useState<EditorialMediaOption["purpose"]>("POSTER"),
    [limit, setLimit] = useState(12),
    [rejected, setRejected] = useState(false),
    [preview, setPreview] = useState<EditorialMediaOption | null>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const filtered = options.filter(
    (option) =>
      option.purpose === purpose &&
      option.image.owner.kind === "TITLE" &&
      (option.eligible || rejected),
  );
  function ownerLabel(option: EditorialMediaOption) {
    const identity = providerIdentityKey(option.image.owner.identity);
    if (option.image.owner.kind === "SEASON") {
      const season = values(document.source.seasons).find(
        (season) => providerIdentityKey(season.identity) === identity,
      );
      return season ? `Season ${season.seasonNumber}` : "Season";
    }
    if (option.image.owner.kind === "PERSON")
      return (
        document.source.people.find(
          (person) => providerIdentityKey(person.identity) === identity,
        )?.name ?? "Person"
      );
    return "Title artwork";
  }
  return (
    <div className="space-y-6">
      <SectionHeading title="Media & videos" />
      <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle pb-3">
        <div role="group" aria-label="Media purpose" className="flex gap-1">
          {(["POSTER", "HERO_ART", "LOGO"] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={purpose === value}
              onClick={() => {
                setPurpose(value);
                setLimit(12);
              }}
              className={`min-h-8 cursor-pointer rounded-sm px-2.5 text-xs focus-visible:outline-2 focus-visible:outline-accent ${purpose === value ? "bg-surface-3 font-medium text-foreground" : "text-foreground-muted hover:text-foreground"}`}
            >
              {value === "POSTER"
                ? document.source.title.type === "GAME"
                  ? "Cover"
                  : "Poster"
                : value === "HERO_ART"
                  ? "Hero"
                  : value === "LOGO"
                    ? "Logo"
                    : "Portrait"}
            </button>
          ))}
        </div>
        <span className="ml-auto text-[11px] text-foreground-muted">
          {edits.selectedMedia.length} images selected
        </span>
        <details className="text-xs text-foreground-muted">
          <summary>Options</summary>
          <label className="mt-2 flex items-center gap-2">
            <Checkbox
              checked={rejected}
              onCheckedChange={(value) => setRejected(value === true)}
            />
            Show rejected images
          </label>
        </details>
      </div>
      <div
        className="grid items-start gap-3"
        style={{
          gridTemplateColumns:
            purpose === "HERO_ART" || purpose === "LOGO"
              ? "repeat(auto-fill, minmax(min(100%, 200px), 260px))"
              : "repeat(auto-fill, minmax(min(100%, 112px), 144px))",
        }}
      >
        {filtered.slice(0, limit).map((option) => {
          const selected = edits.selectedMedia.some(
            (s) => s.key === option.key && s.purpose === option.purpose,
          );
          return (
            <div
              key={`${option.key}:${option.purpose}`}
              className={`min-w-0 overflow-hidden rounded-md border ${selected ? "border-accent bg-accent-muted" : "border-border-default"}`}
            >
              <button
                type="button"
                aria-label={`Inspect ${option.image.owner.kind.toLowerCase()} ${option.image.providerAssetId ?? "image"}`}
                className="block w-full cursor-zoom-in rounded"
                onClick={() => {
                  setPreview(option);
                  dialog.current?.showModal();
                }}
              >
                <PreviewImage
                  className="w-full"
                  hero={
                    option.purpose === "HERO_ART" || option.purpose === "LOGO"
                  }
                  src={providerPreviewImageUrl(option.image)}
                  title={`${option.purpose.replaceAll("_", " ")} candidate`}
                />
              </button>
              <p className="mt-2 px-2 text-[11px] text-foreground-muted">
                {option.image.width ?? "?"} × {option.image.height ?? "?"} ·{" "}
                {option.image.languageCode ?? "—"}
              </p>
              {(!option.eligible || option.recommended) && (
                <p className="mt-1 px-2 text-[10px] text-foreground-secondary">
                  {!option.eligible ? "Rejected" : "Recommended"}
                </p>
              )}
              <Button
                className="mt-2 h-7 w-full rounded-none border-x-0 border-b-0 text-xs max-sm:min-h-9"
                size="sm"
                variant={selected ? "primary" : "secondary"}
                disabled={!option.eligible}
                onClick={() =>
                  onChange({
                    ...edits,
                    selectedMedia: selectEditorialMedia(
                      edits.selectedMedia,
                      option,
                      options,
                    ),
                  })
                }
              >
                {selected ? "Selected · Remove" : "Use image"}
              </Button>
            </div>
          );
        })}
      </div>
      {!filtered.length && (
        <p className="text-sm text-foreground-muted">No images available.</p>
      )}
      {filtered.length > limit && (
        <Button variant="secondary" onClick={() => setLimit(limit + 12)}>
          Show more ({filtered.length - limit})
        </Button>
      )}
      {purpose === "POSTER" &&
        options.some((o) => o.image.owner.kind === "SEASON") && (
          <section className="space-y-3 border-t border-border-subtle pt-4">
            <h3 className="text-xs font-medium">Season posters</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {options
                .filter((o) => o.image.owner.kind === "SEASON" && o.eligible)
                .map((option) => {
                  const selected = edits.selectedMedia.some(
                    (s) => s.key === option.key,
                  );
                  return (
                    <div key={option.key} className="max-w-36 space-y-2">
                      <button
                        type="button"
                        className="block w-full cursor-zoom-in"
                        aria-label={`Inspect ${ownerLabel(option)} poster`}
                        onClick={() => {
                          setPreview(option);
                          dialog.current?.showModal();
                        }}
                      >
                        <PreviewImage
                          src={providerPreviewImageUrl(option.image)}
                          title={ownerLabel(option)}
                        />
                      </button>
                      <p className="text-xs">{ownerLabel(option)}</p>
                      <Button
                        variant={selected ? "primary" : "secondary"}
                        onClick={() =>
                          onChange({
                            ...edits,
                            selectedMedia: selectEditorialMedia(
                              edits.selectedMedia,
                              option,
                              options,
                            ),
                          })
                        }
                      >
                        {selected ? "Remove" : "Use poster"}
                      </Button>
                    </div>
                  );
                })}
            </div>
          </section>
        )}
      <VideoEditor
        document={document}
        edits={edits}
        candidate={candidate}
        onChange={onChange}
      />
      <dialog
        ref={dialog}
        className="m-auto w-[min(52rem,94vw)] max-h-[90dvh] overflow-y-auto rounded-lg border border-border-default bg-surface-1 p-5 text-foreground shadow-overlay backdrop:bg-black/70"
        aria-label="Image preview"
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        {preview && (
          <>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="font-semibold">
                Inspect {preview.purpose.replaceAll("_", " ")}
              </h3>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => dialog.current?.close()}
              >
                Close
              </Button>
            </div>
            <PreviewImage
              className="mx-auto max-h-[60dvh] w-full max-w-xl"
              hero={preview.purpose === "HERO_ART"}
              src={providerPreviewImageUrl(preview.image, "preview")}
              title="Larger provider preview"
            />
            <p className="mt-4 text-sm leading-6 text-foreground-secondary">
              {preview.reason}
            </p>
            <p className="mt-2 break-all text-xs text-foreground-muted">
              {preview.image.provenance.identity.provider} /{" "}
              {preview.image.providerAssetId} · source type{" "}
              {preview.image.sourceType} · purpose {preview.purpose}
            </p>
          </>
        )}
      </dialog>
    </div>
  );
}
