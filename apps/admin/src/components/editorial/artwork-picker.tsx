"use client";

import { useRef, useState } from "react";
import type { CatalogueArtworkDiscovery } from "@townhawll/content/catalogue-editor-media";
import type { EditorialArtwork } from "@townhawll/content/editorial-media";
import { catalogueImageProvider } from "@townhawll/integrations/media-source";
import { AdminLoading, SkeletonBlock } from "@/components/admin/admin-skeleton";
import { ArtworkChoiceCard, ArtworkGrid } from "./artwork-grid";
import { artworkDimensions } from "./artwork-quality-dialog";
import { ImagePreviewDialog } from "./image-preview-dialog";
import { EditorButton } from "./fields";

type Choice = EditorialArtwork["items"][number]["choices"][number];
type Preview = { src: string | null; heading: string; alt: string };

const discoveryMessages = {
  unmapped: "There is no supported provider mapping for this artwork.",
  unavailable:
    "The provider could not be reached. Try again or choose a saved image.",
  partial:
    "Some provider images could not be loaded. Try again to check for more.",
};

export function ArtworkPicker({
  choices,
  busy,
  hero,
  save,
  saveUrl,
  discover,
  label,
}: {
  choices: Choice[];
  busy: boolean;
  hero: boolean;
  save: (key: string, discovered: boolean) => void;
  saveUrl?: ((url: string) => void) | undefined;
  discover?: (() => Promise<CatalogueArtworkDiscovery>) | undefined;
  label: string;
}) {
  const [key, setKey] = useState("");
  const [source, setSource] = useState("");
  const [inspectedUrl, setInspectedUrl] = useState<string>();
  const [result, setResult] = useState<CatalogueArtworkDiscovery>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string>();
  const [limit, setLimit] = useState(12);
  const [preview, setPreview] = useState<Preview | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const savedKeys = new Set(choices.map((choice) => choice.key));
  const options = [
    ...choices.map((choice) => ({ ...choice, discovered: false })),
    ...(result?.choices ?? [])
      .filter((choice) => !savedKeys.has(choice.key))
      .map((choice) => ({ ...choice, discovered: true })),
  ];
  const choice = options.find((option) => option.key === key);
  const parsedUrl = URL.parse(source.trim());
  const providerUrl =
    parsedUrl && !parsedUrl.hash && catalogueImageProvider(parsedUrl)
      ? parsedUrl.href
      : null;
  if (!options.length && !saveUrl && !discover) return null;

  function inspect(src: string | null, heading: string) {
    setPreview({ src, heading, alt: "Larger provider preview" });
    dialog.current?.showModal();
  }
  async function search() {
    if (!discover || searching) return;
    setSearching(true);
    setSearchError(undefined);
    try {
      setResult(await discover());
      setLimit(12);
    } catch (error) {
      setSearchError(
        error instanceof Error
          ? error.message
          : "Provider images could not be loaded.",
      );
    } finally {
      setSearching(false);
    }
  }
  return (
    <details className="space-y-3 text-sm">
      <summary className="cursor-pointer">{label}</summary>
      {discover && (
        <EditorButton
          variant="secondary"
          disabled={searching || busy}
          onClick={() => void search()}
        >
          {result ? "Refresh provider artwork" : "Find provider artwork"}
        </EditorButton>
      )}
      {searching && (
        <AdminLoading label="Finding provider artwork…">
          {!options.length && (
            <ArtworkGrid hero={hero}>
              {[1, 2, 3].map((index) => (
                <SkeletonBlock
                  className={hero ? "aspect-video" : "aspect-2/3"}
                  key={index}
                />
              ))}
            </ArtworkGrid>
          )}
        </AdminLoading>
      )}
      {searchError && (
        <p role="alert" className="text-xs text-danger">
          {searchError}
        </p>
      )}
      {!searching &&
        !searchError &&
        result &&
        result.status !== "available" && (
          <p role="status" className="text-xs text-foreground-secondary">
            {discoveryMessages[result.status]}
          </p>
        )}
      {!searching &&
        !searchError &&
        result?.status === "available" &&
        !result.choices.length && (
          <p role="status" className="text-xs text-foreground-secondary">
            No suitable provider images were found.
          </p>
        )}
      {!!options.length && (
        <>
          <ArtworkGrid hero={hero}>
            {options.slice(0, limit).map((option, index) => (
              <ArtworkChoiceCard
                key={option.key}
                hero={hero}
                selected={key === option.key}
                disabled={busy}
                src={option.previewUrl}
                title={`${option.provider} candidate ${index + 1}`}
                inspectLabel={`Inspect ${option.provider} image ${index + 1}`}
                metadata={`${artworkDimensions(option.width, option.height)} · ${option.language ?? "—"}`}
                note={option.provider}
                actionLabel={key === option.key ? "Selected" : "Use image"}
                onInspect={() =>
                  inspect(
                    option.largePreviewUrl ?? option.previewUrl,
                    `${option.provider} artwork`,
                  )
                }
                onSelect={() => setKey(option.key)}
              />
            ))}
          </ArtworkGrid>
          {options.length > limit && (
            <EditorButton
              variant="secondary"
              onClick={() => setLimit(limit + 12)}
            >
              Show more ({options.length - limit})
            </EditorButton>
          )}
          <EditorButton
            variant="secondary"
            disabled={!choice || busy}
            onClick={() => {
              if (choice) save(choice.key, choice.discovered);
            }}
          >
            {busy ? "Saving selection…" : "Queue selected image"}
          </EditorButton>
        </>
      )}
      {saveUrl && (
        <div className="flex max-w-xl flex-wrap items-end gap-2">
          <label className="grid min-w-52 flex-1 gap-1 text-xs">
            Provider image URL
            <input
              type="url"
              value={source}
              onChange={(event) => setSource(event.target.value)}
              placeholder="https://…"
              maxLength={4096}
              className="rounded-md border border-border-default bg-surface-1 p-2"
            />
          </label>
          <EditorButton
            variant="secondary"
            disabled={!providerUrl || busy}
            onClick={() => {
              if (!providerUrl) return;
              setInspectedUrl(providerUrl);
              inspect(providerUrl, "Provider image URL");
            }}
          >
            Preview URL
          </EditorButton>
          <EditorButton
            variant="secondary"
            disabled={!providerUrl || inspectedUrl !== providerUrl || busy}
            onClick={() => {
              if (providerUrl) saveUrl(providerUrl);
            }}
          >
            Queue provider URL
          </EditorButton>
        </div>
      )}
      <ImagePreviewDialog
        dialogRef={dialog}
        image={preview && { ...preview, hero }}
      />
    </details>
  );
}
