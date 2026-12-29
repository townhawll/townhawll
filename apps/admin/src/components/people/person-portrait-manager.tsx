"use client";

import { useEffect, useState } from "react";
import type { EditorialArtworkHistory } from "@townhawll/content/editorial-media";
import type { PersonPortrait } from "@townhawll/content/people-contracts";
import { Badge, Button } from "@townhawll/ui";
import { PreviewImage } from "../content-import/preview-image";
import { ArtworkPicker } from "../editorial/artwork-picker";
import { ArtworkOptimizationStats } from "../editorial/media-processing-status";
import { mutatePerson, PeopleClientError } from "./people-client";

const statusLabels: Record<string, string> = {
  ACTIVE: "Active",
  ACTIVATING: "Activating",
  QUEUED: "Pending dispatch",
  PENDING: "Queued for processing",
  PROCESSING: "Processing",
  FAILED: "Failed",
  NOT_QUEUED: "Not queued",
  DELETING: "Being removed",
  DELETED: "Removed",
  SUPERSEDED: "Superseded",
};

const failureMessages: Record<string, string> = {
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
    "The active portrait changed before this replacement could activate.",
  VERSION_INCOMPLETE: "One or more required optimized variants are missing.",
};

function isPendingState(state: string | undefined) {
  return Boolean(
    state && ["QUEUED", "PENDING", "PROCESSING", "ACTIVATING"].includes(state),
  );
}

export function PersonPortraitManager({
  personId,
  portrait,
  canEdit,
  archived,
  onPortraitChange,
}: {
  personId: string;
  portrait: PersonPortrait;
  canEdit: boolean;
  archived: boolean;
  onPortraitChange: (next: PersonPortrait) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [history, setHistory] = useState<EditorialArtworkHistory | null>(null);
  const [statusError, setStatusError] = useState<string>();

  const pendingState = isPendingState(portrait?.state);

  useEffect(() => {
    if (!pendingState || busy) return;
    let active = true;
    let timer: number;
    async function poll() {
      try {
        const next = await mutatePerson(personId, { action: "portraitStatus" });
        if (!active) return;
        setStatusError(undefined);
        onPortraitChange(next);
        if (!isPendingState(next?.state)) return;
      } catch (cause) {
        if (!active) return;
        setStatusError(
          cause instanceof PeopleClientError
            ? cause.message
            : "Could not refresh portrait status.",
        );
      }
      timer = window.setTimeout(() => void poll(), 2500);
    }
    timer = window.setTimeout(() => void poll(), 2500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [busy, onPortraitChange, pendingState, personId, portrait?.operationId]);

  const selectionPayload = {
    assetId: portrait?.assetId ?? null,
    revision: portrait?.lifecycleRevision ?? null,
    selectionId: portrait?.operationId ?? null,
  };

  async function runSelect(key: string) {
    setBusy(true);
    setError(undefined);
    try {
      const next = await mutatePerson(personId, {
        action: "selectPortrait",
        ...selectionPayload,
        key,
      });
      onPortraitChange(next);
      setHistory(null);
      setHistoryOpen(false);
    } catch (cause) {
      setError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not select this portrait.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function runManual(url: string) {
    setBusy(true);
    setError(undefined);
    try {
      const next = await mutatePerson(personId, {
        action: "manualPortrait",
        ...selectionPayload,
        url,
      });
      onPortraitChange(next);
      setHistory(null);
      setHistoryOpen(false);
    } catch (cause) {
      setError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not save this portrait URL.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function runRetry() {
    if (!portrait?.operationId) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await mutatePerson(personId, {
        action: "retryPortrait",
        operationId: portrait.operationId,
      });
      onPortraitChange(next);
    } catch (cause) {
      setError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not retry portrait processing.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function loadHistory() {
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    setHistoryLoading(true);
    setError(undefined);
    try {
      const items = await mutatePerson(personId, { action: "portraitHistory" });
      setHistory(items);
    } catch (cause) {
      setError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not load portrait history.",
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  async function runRollback(versionId: string) {
    if (!portrait?.currentVersionId) return;
    if (
      !window.confirm(
        "Restore this retained portrait? The current portrait will be kept in history.",
      )
    ) {
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const next = await mutatePerson(personId, {
        action: "rollbackPortrait",
        versionId,
        currentVersionId: portrait.currentVersionId,
        revision: portrait.lifecycleRevision,
        confirmed: true,
      });
      onPortraitChange(next);
      setHistory(null);
      setHistoryOpen(false);
    } catch (cause) {
      setError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not restore this portrait version.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function refreshStatus() {
    setBusy(true);
    try {
      onPortraitChange(
        await mutatePerson(personId, { action: "portraitStatus" }),
      );
      setError(undefined);
      setStatusError(undefined);
      setHistoryOpen(false);
      setHistory(null);
    } catch (cause) {
      setStatusError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not refresh portrait status.",
      );
    } finally {
      setBusy(false);
    }
  }

  const previewUrl =
    portrait?.activeImage?.previewUrl ?? portrait?.selectedPreviewUrl ?? null;

  return (
    <section className="space-y-4 rounded-lg border border-border-default bg-surface-1 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Portrait</h2>
          {portrait && (
            <Badge
              variant={
                portrait.state === "ACTIVE"
                  ? "success"
                  : portrait.state === "FAILED"
                    ? "danger"
                    : "neutral"
              }
            >
              {statusLabels[portrait.state] ?? portrait.state}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          {portrait?.canRetry &&
            portrait.operationId &&
            canEdit &&
            !archived && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void runRetry()}
              >
                Retry processing
              </Button>
            )}
          {portrait && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || historyLoading}
              onClick={() => void loadHistory()}
            >
              {historyOpen ? "Hide history" : "History"}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div className="w-24 shrink-0 overflow-hidden rounded-md border border-border-subtle bg-surface-2">
          {previewUrl ? (
            <PreviewImage
              title="Person portrait"
              src={previewUrl}
              className="aspect-[2/3] w-full object-cover"
            />
          ) : (
            <div className="flex aspect-[2/3] w-full items-center justify-center text-xs text-foreground-secondary">
              No portrait
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2 text-xs text-foreground-secondary">
          {!portrait && <p>No portrait has been selected yet.</p>}
          {portrait?.activeImage && (
            <ArtworkOptimizationStats
              image={{
                ...portrait.activeImage,
                originalUrl: portrait.activeImage.previewUrl,
                sourceWidth: portrait.activeImage.width,
                sourceHeight: portrait.activeImage.height,
              }}
            />
          )}
          {pendingState && (
            <p role="status">
              Portrait processing is in progress. Checking status automatically…
            </p>
          )}
          {portrait?.failureCode && (
            <p role="alert" className="text-destructive">
              {failureMessages[portrait.failureCode] ??
                `Processing failed (${portrait.failureCode}).`}
            </p>
          )}
        </div>
      </div>

      {(error || statusError) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="alert" className="text-xs text-destructive">
            {error ?? statusError}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void refreshStatus()}
          >
            Refresh portrait status
          </Button>
        </div>
      )}

      {canEdit && !archived && (
        <div className="border-t border-border-subtle pt-3">
          <ArtworkPicker
            choices={[]}
            busy={busy}
            hero={false}
            label={
              portrait?.currentVersionId ? "Replace portrait" : "Add portrait"
            }
            discover={() =>
              mutatePerson(personId, { action: "discoverPortraits" })
            }
            save={(key) => void runSelect(key)}
            saveUrl={(url) => void runManual(url)}
          />
        </div>
      )}

      {historyOpen && (
        <div className="space-y-2 border-t border-border-subtle pt-3">
          <h3 className="text-xs font-semibold text-foreground-secondary">
            Portrait history
          </h3>
          {historyLoading && (
            <p className="text-xs text-foreground-secondary" role="status">
              Loading history…
            </p>
          )}
          {history && history.length === 0 && (
            <p className="text-xs text-foreground-secondary">
              No portrait versions recorded yet.
            </p>
          )}
          {history && history.length > 0 && (
            <ul className="divide-y divide-border-subtle rounded-md border border-border-subtle">
              {history.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {entry.previewUrl ? (
                      <PreviewImage
                        title="Portrait version"
                        src={entry.previewUrl}
                        className="aspect-[2/3] w-8 shrink-0 rounded-sm object-cover"
                      />
                    ) : (
                      <div className="aspect-[2/3] w-8 shrink-0 rounded-sm bg-surface-2" />
                    )}
                    <div className="min-w-0">
                      <p className="font-medium text-foreground-primary">
                        {statusLabels[entry.state] ?? entry.state}
                      </p>
                      {(entry.replacedAt || entry.unavailableReason) && (
                        <p className="text-foreground-secondary">
                          {entry.unavailableReason ??
                            `Replaced ${new Date(entry.replacedAt!).toLocaleString("en")}`}
                        </p>
                      )}
                    </div>
                  </div>
                  {entry.canRollback &&
                    canEdit &&
                    !archived &&
                    portrait?.currentVersionId && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => void runRollback(entry.id)}
                      >
                        Restore
                      </Button>
                    )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
