"use client";

import { useEffect, useState } from "react";
import { Select } from "@townhawll/ui";
import type {
  EditorialArtwork,
  EditorialArtworkHistory,
} from "@townhawll/content/editorial-media";
import { AdminLoading, SkeletonBlock } from "@/components/admin/admin-skeleton";
import { PreviewImage } from "../content-import/preview-image";
import { EditorButton } from "./fields";
import {
  ArtworkQualityDialog,
  artworkBytes as bytes,
  artworkDimensions as dimensions,
  artworkSizeChange,
} from "./artwork-quality-dialog";

type Artwork = EditorialArtwork["items"][number];
type Choice = Artwork["choices"][number];

const statuses: Record<string, string> = {
  ACTIVE: "Active",
  ACTIVATING: "Activating",
  QUEUED: "Pending dispatch",
  PENDING: "Queued for processing",
  PROCESSING: "Processing",
  FAILED: "Failed",
  NOT_QUEUED: "Processing has not been requested",
  DELETING: "Being removed",
  DELETED: "Removed",
  SUPERSEDED: "Superseded",
};
const failures: Record<string, string> = {
  HTTP_FAILURE: "The provider could not serve this image.",
  DOWNLOAD_TIMEOUT: "The provider download timed out.",
  DOWNLOAD_TOO_LARGE: "This file exceeds the source image size limit.",
  INVALID_SOURCE_URL: "This provider image URL is unsupported.",
  UPLOAD_FAILED: "The image could not be uploaded to storage.",
  PARTIAL_UPLOAD: "Some optimized variants could not be uploaded.",
  PROCESSING_LEASE_EXPIRED: "Processing stopped before it finished.",
  DELIVERY_RETRIES_EXHAUSTED:
    "The processor could not be reached after several attempts.",
  DELIVERY_NOT_CONFIRMED: "The queue did not confirm delivery.",
  CURRENT_VERSION_CHANGED:
    "The active artwork changed before this replacement could activate.",
  VERSION_INCOMPLETE: "One or more required optimized variants are missing.",
};
const isPending = (state: string) =>
  ["QUEUED", "PENDING", "PROCESSING", "ACTIVATING"].includes(state);

export function ArtworkOptimizationStats({
  image,
}: {
  image: NonNullable<Artwork["activeImage"]>;
}) {
  if (image.variants.length === 0) return null;
  const total = image.variants.reduce(
    (sum, variant) => sum + variant.byteSize,
    0,
  );
  const reduction = artworkSizeChange(image.sourceByteSize, total);
  return (
    <details className="text-xs text-foreground-muted">
      <summary className="cursor-pointer">Optimization details</summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>Original</dt>
        <dd>
          {dimensions(image.sourceWidth, image.sourceHeight)} ·{" "}
          {bytes(image.sourceByteSize)}
        </dd>
        {image.variants.map((variant) => (
          <div className="contents" key={variant.type}>
            <dt>{variant.type}</dt>
            <dd>
              {dimensions(variant.width, variant.height)} ·{" "}
              {bytes(variant.byteSize)}
            </dd>
          </div>
        ))}
        <dt>Total optimized</dt>
        <dd>
          {bytes(total)}
          {reduction && ` · ${reduction}`}
        </dd>
      </dl>
    </details>
  );
}

function ArtworkPicker({
  choices,
  busy,
  hero,
  save,
  saveUrl,
  label,
}: {
  choices: Choice[];
  busy: boolean;
  hero: boolean;
  save: (key: string) => void;
  saveUrl?: ((url: string) => void) | undefined;
  label: string;
}) {
  const [key, setKey] = useState("");
  const [source, setSource] = useState("");
  const choice = choices.find((option) => option.key === key);
  if (choices.length === 0 && !saveUrl) return null;
  return (
    <details className="space-y-2 text-sm">
      <summary className="cursor-pointer">{label}</summary>
      {choices.length > 0 && (
        <>
          <label className="flex max-w-sm flex-col gap-1 text-xs">
            Provider image
            <Select
              aria-label="Provider image"
              value={key || "__none__"}
              onValueChange={(next) => setKey(next === "__none__" ? "" : next)}
              options={[
                { value: "__none__", label: "Choose an image" },
                ...choices.map((option, index) => ({
                  value: option.key,
                  label: `${option.provider} · Image ${index + 1} · ${dimensions(option.width, option.height)}`,
                })),
              ]}
            />
          </label>
          {choice && (
            <PreviewImage
              src={choice.previewUrl}
              hero={hero}
              title="Replacement provider preview"
              className={hero ? "max-w-36" : "w-16"}
            />
          )}
          <EditorButton
            variant="secondary"
            disabled={!choice || busy}
            onClick={() => {
              if (choice) save(choice.key);
            }}
          >
            {busy ? "Saving selection…" : "Queue selected image"}
          </EditorButton>
        </>
      )}
      {saveUrl && (
        <div className="flex max-w-lg flex-wrap items-end gap-2">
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
            disabled={!source.trim() || busy}
            onClick={() => saveUrl(source.trim())}
          >
            Queue provider URL
          </EditorButton>
        </div>
      )}
    </details>
  );
}

export function MediaProcessingStatus({
  draftId,
  request,
  allowProviderUrl = false,
  onPosterReady,
  onPublish,
}: {
  draftId: string;
  request: <T>(body: object) => Promise<T>;
  allowProviderUrl?: boolean;
  onPublish?: (() => Promise<void>) | undefined;
  onPosterReady?:
    | ((ready: boolean, previewUrl: string | null, pending: boolean) => void)
    | undefined;
}) {
  const [result, setResult] = useState<EditorialArtwork>();
  const [comparison, setComparison] = useState<{
    title: string;
    image: NonNullable<Artwork["activeImage"]>;
  }>();
  const [error, setError] = useState<string>();
  const [feedback, setFeedback] = useState<string>();
  const [working, setWorking] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const [history, setHistory] = useState<{
    assetId: string;
    rows: EditorialArtworkHistory;
  }>();
  const [waitingForHistory, setWaitingForHistory] = useState<string>();
  const readyToPublish =
    result?.posterReady === true &&
    result.items.every((item) => item.state === "ACTIVE");

  useEffect(() => {
    let active = true;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const status = await request<EditorialArtwork>({
          action: "mediaStatus",
          id: draftId,
        });
        if (!active) return;
        setResult(status);
        const poster = status.items.find(
          (item) =>
            item.purpose === "POSTER" && item.seasonNumber === undefined,
        );
        onPosterReady?.(
          status.posterReady,
          poster?.activeImage?.previewUrl ?? null,
          !!poster && isPending(poster.state),
        );
        setError((current) =>
          current === "Artwork status could not be refreshed."
            ? undefined
            : current,
        );
        pending = status.items.some(({ state }) => isPending(state));
      } catch {
        if (active) setError("Artwork status could not be refreshed.");
      } finally {
        if (active && pending) timer = setTimeout(() => void poll(), 5_000);
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [draftId, refresh, request, onPosterReady]);

  async function change(assetId: string, body: object) {
    setWorking(assetId);
    setError(undefined);
    setFeedback(undefined);
    try {
      const updated = await request<
        EditorialArtwork & { queuedMissingArtwork?: number }
      >({ ...body, id: draftId });
      setResult(updated);
      if (updated.queuedMissingArtwork !== undefined)
        setFeedback(
          updated.queuedMissingArtwork
            ? `Queued ${updated.queuedMissingArtwork} artwork jobs.`
            : "No eligible missing artwork was found in the original import.",
        );
      setHistory(undefined);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The artwork change could not be confirmed.",
      );
      setRefresh((value) => value + 1);
    } finally {
      setWorking(undefined);
    }
  }

  async function loadHistory(assetId: string) {
    setWaitingForHistory(assetId);
    setError(undefined);
    try {
      setHistory({
        assetId,
        rows: await request<EditorialArtworkHistory>({
          action: "mediaHistory",
          id: draftId,
          assetId,
        }),
      });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Version history could not be loaded.",
      );
    } finally {
      setWaitingForHistory(undefined);
    }
  }

  async function publish() {
    if (!onPublish || !readyToPublish || working || error) return;
    setWorking("publish");
    try {
      await onPublish();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The title could not be published.",
      );
    } finally {
      setWorking(undefined);
    }
  }

  function rollback(item: Artwork, versionId: string) {
    if (
      item.currentVersionId &&
      window.confirm(
        "Restore this retained image? The current artwork will be retained and any queued replacement will be superseded.",
      )
    )
      void change(item.id, {
        action: "rollbackMedia",
        assetId: item.id,
        versionId,
        revision: item.lifecycleRevision,
        currentVersionId: item.currentVersionId,
        confirmed: true,
      });
  }

  return (
    <section
      aria-labelledby="artwork-status-heading"
      className="space-y-3 border-y border-border-subtle py-4"
    >
      <h2 id="artwork-status-heading" className="font-semibold">
        Media & artwork
      </h2>
      {error && (
        <div className="flex items-center justify-between gap-2">
          <p role="alert" className="text-sm">
            {error}
          </p>
          <EditorButton
            variant="secondary"
            onClick={() => {
              setError(undefined);
              setRefresh((value) => value + 1);
            }}
          >
            Refresh status
          </EditorButton>
        </div>
      )}
      {!result && !error && (
        <AdminLoading label="Loading artwork status…">
          <SkeletonBlock className="h-4 w-4/5 max-w-96" />
          <div className="flex items-start gap-3 border-t border-border-subtle py-3">
            <SkeletonBlock className="aspect-[2/3] w-[4.5rem] shrink-0 sm:w-20" />
            <div className="min-w-0 flex-1 space-y-2">
              <SkeletonBlock className="h-4 w-3/4 max-w-40" />
              <SkeletonBlock className="h-4 w-1/2 max-w-24" />
              <SkeletonBlock className="h-8 w-24" />
            </div>
          </div>
        </AdminLoading>
      )}
      {result && (
        <>
          <p className="text-sm text-foreground-muted">
            {result.posterReady
              ? "Title poster ready for publication."
              : "Publication blocker: the title poster needs active CARD and MASTER variants."}
          </p>
          {result.items.length === 0 && (
            <p className="text-sm text-foreground-muted">
              No artwork selected.
            </p>
          )}
          <ul className="divide-y divide-border-subtle">
            {result.items.map((item) => {
              const hero = item.purpose === "HERO_ART";
              const imageSize = hero
                ? "max-w-36 sm:max-w-40"
                : "w-[4.5rem] sm:w-20";
              const title = item.personName
                ? `${item.personName} portrait`
                : item.seasonNumber !== undefined
                  ? `Season ${item.seasonNumber} poster`
                  : hero
                    ? "Hero image"
                    : "Title poster";
              const activeImage = item.activeImage;
              const operationId = item.operationId;
              const shownHistory =
                history?.assetId === item.id ? history.rows : undefined;
              return (
                <li key={item.id} className="space-y-2 py-3 text-sm">
                  <div className="flex flex-wrap items-start gap-3">
                    {activeImage && (
                      <figure className="space-y-0.5">
                        <PreviewImage
                          src={activeImage.previewUrl}
                          hero={hero}
                          title="Active optimized artwork"
                          className={imageSize}
                        />
                        <figcaption className="text-[11px] text-foreground-muted">
                          Active
                        </figcaption>
                      </figure>
                    )}
                    {item.selectedPreviewUrl && (
                      <figure className="space-y-0.5">
                        <PreviewImage
                          src={item.selectedPreviewUrl}
                          hero={hero}
                          title="Selected provider artwork"
                          className={imageSize}
                        />
                        <figcaption className="text-[11px] text-foreground-muted">
                          {item.state === "ACTIVE"
                            ? "Provider"
                            : "Selected source"}
                        </figcaption>
                      </figure>
                    )}
                    <div className="min-w-36 flex-1 space-y-1">
                      <p className="font-medium">{title}</p>
                      <p
                        role={isPending(item.state) ? "status" : undefined}
                        className="text-foreground-muted"
                      >
                        {statuses[item.state] ?? item.state}
                        {item.active && item.state !== "ACTIVE"
                          ? " · Previous artwork active"
                          : ""}
                      </p>
                      {item.failureCode && (
                        <p className="text-foreground-muted">
                          {failures[item.failureCode] ??
                            `Processing failed (${item.failureCode.replaceAll("_", " ").toLowerCase()}).`}
                        </p>
                      )}
                      {activeImage && (
                        <>
                          <ArtworkOptimizationStats image={activeImage} />
                          {activeImage.variants.length > 0 && (
                            <EditorButton
                              variant="secondary"
                              onClick={() =>
                                setComparison({ title, image: activeImage })
                              }
                            >
                              Compare quality
                            </EditorButton>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  {item.canRetry && operationId && (
                    <EditorButton
                      variant="secondary"
                      disabled={!!working}
                      onClick={() =>
                        void change(item.id, {
                          action: "retryMedia",
                          operationId,
                        })
                      }
                    >
                      Retry
                    </EditorButton>
                  )}
                  {item.canManage && (
                    <ArtworkPicker
                      choices={item.choices}
                      hero={hero}
                      busy={!!working}
                      label="Replace artwork"
                      saveUrl={
                        allowProviderUrl
                          ? (url) =>
                              void change(item.id, {
                                action: "manualMedia",
                                url,
                                purpose: item.purpose,
                                assetId: item.id,
                                revision: item.lifecycleRevision,
                                selectionId: item.operationId ?? null,
                              })
                          : undefined
                      }
                      save={(key) =>
                        void change(item.id, {
                          action: "replaceMedia",
                          purpose: item.purpose,
                          key,
                          assetId: item.id,
                          revision: item.lifecycleRevision,
                          selectionId: item.operationId ?? null,
                        })
                      }
                    />
                  )}
                  {item.active && (
                    <EditorButton
                      variant="ghost"
                      disabled={!!waitingForHistory}
                      onClick={() =>
                        shownHistory
                          ? setHistory(undefined)
                          : void loadHistory(item.id)
                      }
                    >
                      {waitingForHistory === item.id
                        ? "Loading versions…"
                        : shownHistory
                          ? "Hide version history"
                          : "Version history"}
                    </EditorButton>
                  )}
                  {shownHistory && (
                    <ul className="space-y-2">
                      {shownHistory.length === 0 && (
                        <li className="text-foreground-muted">
                          No previous versions.
                        </li>
                      )}
                      {shownHistory.map((version) => (
                        <li
                          key={version.id}
                          className="flex flex-wrap items-center gap-3"
                        >
                          <PreviewImage
                            src={version.previewUrl}
                            hero={hero}
                            title="Previous artwork"
                            className={imageSize}
                          />
                          <span className="flex-1 text-xs text-foreground-muted">
                            {version.state === "RETAINED" && version.expiresAt
                              ? `Retained until ${new Date(version.expiresAt).toLocaleString()}`
                              : version.state === "EXPIRED"
                                ? "Retention expired"
                                : (statuses[version.state] ?? version.state)}
                            {version.unavailableReason ===
                              "VERSION_INCOMPLETE" &&
                              " · Required variants are missing"}
                          </span>
                          {version.canRollback && item.currentVersionId && (
                            <EditorButton
                              variant="secondary"
                              disabled={!!working}
                              onClick={() => rollback(item, version.id)}
                            >
                              Restore
                            </EditorButton>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          {result.additions.map((item) => (
            <ArtworkPicker
              key={item.purpose}
              choices={item.choices}
              hero={item.purpose === "HERO_ART"}
              busy={!!working}
              label={
                item.purpose === "POSTER"
                  ? "Add title poster"
                  : "Add hero image"
              }
              saveUrl={
                allowProviderUrl
                  ? (url) =>
                      void change(item.purpose, {
                        action: "manualMedia",
                        url,
                        purpose: item.purpose,
                        assetId: null,
                        revision: null,
                        selectionId: null,
                      })
                  : undefined
              }
              save={(key) =>
                void change(item.purpose, {
                  action: "replaceMedia",
                  purpose: item.purpose,
                  key,
                  assetId: null,
                  revision: null,
                  selectionId: null,
                })
              }
            />
          ))}
          {feedback && (
            <p role="status" className="text-sm text-foreground-secondary">
              {feedback}
            </p>
          )}
          {allowProviderUrl && !!result.missingArtwork?.length && (
            <details className="space-y-2 text-sm">
              <summary className="cursor-pointer">
                Add missing season or contributor artwork
              </summary>
              <EditorButton
                variant="secondary"
                disabled={!!working}
                onClick={() =>
                  void change("missing-artwork", {
                    action: "processMissingArtwork",
                  })
                }
              >
                Process missing artwork
              </EditorButton>
              {result.missingArtwork.map(({ id, purpose, label }) => (
                <ArtworkPicker
                  key={id}
                  choices={[]}
                  hero={false}
                  busy={!!working}
                  label={
                    purpose === "POSTER"
                      ? `Add poster · ${label}`
                      : `Add portrait · ${label}`
                  }
                  save={() => undefined}
                  saveUrl={(url) =>
                    void change(id, {
                      action: "manualMedia",
                      purpose,
                      url,
                      assetId: null,
                      revision: null,
                      selectionId: null,
                      ...(purpose === "POSTER"
                        ? { seasonId: id }
                        : { personId: id }),
                    })
                  }
                />
              ))}
            </details>
          )}
        </>
      )}
      {comparison && (
        <ArtworkQualityDialog
          {...comparison}
          onClose={() => setComparison(undefined)}
        />
      )}
      {onPublish && result && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-4">
          <EditorButton
            type="button"
            disabled={!readyToPublish || !!working || !!error}
            onClick={() => {
              if (window.confirm("Publish this title to the public catalogue?"))
                void publish();
            }}
          >
            {working === "publish" ? "Publishing…" : "Publish title"}
          </EditorButton>
          {!readyToPublish && (
            <p className="text-sm text-foreground-muted">
              All selected artwork must finish processing before publication.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
