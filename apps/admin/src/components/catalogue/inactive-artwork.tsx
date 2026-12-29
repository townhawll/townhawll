"use client";

import { useEffect, useRef, useState } from "react";
import type {
  CatalogueArtworkCleanupResult,
  InactiveCatalogueArtwork,
} from "@townhawll/content/catalogue-editor-media";
import { PreviewImage } from "../content-import/preview-image";
import { artworkBytes } from "../editorial/artwork-quality-dialog";
import { EditorButton } from "../editorial/fields";

type Version = InactiveCatalogueArtwork["versions"][number];
type Request = <T>(body: object) => Promise<T>;

const blocked = new Map([
  ["SHARED_ARTWORK", "Used by another catalogue record"],
  ["REPLACEMENT_PENDING", "Artwork processing or replacement is pending"],
  ["WITHIN_RETENTION", "Protected for restoration"],
  ["WITHIN_FAILURE_GRACE", "Protected by the failure grace period"],
  ["ABANDONED_WRITE_UNCERTAIN", "Waiting for storage reconciliation"],
  ["CLEANUP_IN_PROGRESS", "Cleanup in progress"],
  ["ACTIVE_VERSION", "Now active"],
  ["UNSAFE_STORAGE_HISTORY", "Storage history requires reconciliation"],
  ["PROCESSING_RETRY_AVAILABLE", "Image processing can be retried"],
  ["VERSION_PROTECTED", "Protected by the media lifecycle"],
  [
    "OBJECT_OWNERSHIP_CONFLICT",
    "The processor could not verify storage ownership",
  ],
  ["MAINTENANCE_PAUSED", "Media maintenance is paused"],
  ["PARTIAL_DELETION", "Some files could not be removed"],
  ["MEDIA_PROCESSOR_UNAVAILABLE", "The cleanup result could not be confirmed"],
]);

function label(version: Version) {
  if (version.personName) return `${version.personName} portrait`;
  if (version.seasonNumber !== null)
    return `Season ${version.seasonNumber} poster`;
  return version.purpose === "HERO_ART" ? "Backdrop" : "Title poster";
}

export function InactiveArtwork({
  request,
  artworkRevision,
  mediaBusy,
}: {
  request: Request;
  artworkRevision: string;
  mediaBusy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [inventory, setInventory] = useState<InactiveCatalogueArtwork>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [summary, setSummary] = useState<{ removed: number; failed: number }>();
  const [failures, setFailures] = useState<
    Record<string, CatalogueArtworkCleanupResult>
  >({});
  const active = useRef(false);
  const eligible =
    inventory?.versions.filter((version) => version.blocked === null) ?? [];
  const sized = eligible.filter((version) => version.knownBytes !== null);
  const knownBytes = sized.reduce(
    (total, version) => total + Number(version.knownBytes),
    0,
  );
  const disabled =
    !!progress ||
    loading ||
    mediaBusy ||
    !!error ||
    !inventory?.maintenanceEnabled;

  useEffect(() => {
    if (!open) return;
    let current = true;
    async function load() {
      setLoading(true);
      setError(false);
      try {
        const next = await request<InactiveCatalogueArtwork>({
          action: "inactiveArtwork",
        });
        if (current) setInventory(next);
      } catch {
        if (current) setError(true);
      } finally {
        if (current) setLoading(false);
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [artworkRevision, open, refresh, request]);

  async function remove(versions: readonly Version[]) {
    if (
      disabled ||
      active.current ||
      !versions.length ||
      !window.confirm(
        `Permanently delete ${versions.length} inactive artwork ${versions.length === 1 ? "version" : "versions"}? Deleted artwork cannot be restored.`,
      )
    )
      return;
    active.current = true;
    setSummary(undefined);
    setProgress({ done: 0, total: versions.length });
    const failed: Record<string, CatalogueArtworkCleanupResult> = {};
    const removed = new Set<string>();
    try {
      for (const version of versions) {
        const result = await request<CatalogueArtworkCleanupResult>({
          action: "cleanupArtwork",
          assetId: version.assetId,
          versionId: version.versionId,
          confirmed: true,
        }).catch((): CatalogueArtworkCleanupResult => ({
          ok: false,
          outcome: "FAILED",
          code: "MEDIA_PROCESSOR_UNAVAILABLE",
          retryable: true,
        }));
        if (result.ok) removed.add(version.versionId);
        else failed[version.versionId] = result;
        setProgress({
          done: removed.size + Object.keys(failed).length,
          total: versions.length,
        });
      }
      setFailures((previous) => ({
        ...Object.fromEntries(
          Object.entries(previous).filter(([id]) => !removed.has(id)),
        ),
        ...failed,
      }));
      setInventory(
        (previous) =>
          previous && {
            ...previous,
            versions: previous.versions.filter(
              ({ versionId }) => !removed.has(versionId),
            ),
          },
      );
      setSummary({ removed: removed.size, failed: Object.keys(failed).length });
    } finally {
      active.current = false;
      setProgress(undefined);
      setRefresh((value) => value + 1);
    }
  }

  return (
    <details
      className="space-y-3 border-t border-border-subtle pt-3"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-sm font-semibold">
        Inactive artwork
      </summary>
      {loading && !inventory && (
        <p role="status" className="text-sm">
          Loading inactive artwork…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          Inactive artwork could not be refreshed.
        </p>
      )}
      {inventory && !inventory.maintenanceEnabled && (
        <p role="status" className="text-sm text-foreground-secondary">
          Media maintenance is paused.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {inventory && (
          <p className="text-sm text-foreground-secondary">
            {eligible.length} eligible{" "}
            {eligible.length === 1 ? "version" : "versions"}
            {sized.length > 0 &&
              ` · ${artworkBytes(knownBytes)} in recorded variants`}
            {sized.length < eligible.length &&
              " · Some storage sizes are unavailable"}
          </p>
        )}
        <EditorButton
          variant="secondary"
          disabled={loading || !!progress}
          onClick={() => setRefresh((value) => value + 1)}
        >
          Refresh inactive artwork
        </EditorButton>
        <EditorButton
          variant="destructive"
          disabled={disabled || !eligible.length}
          onClick={() => void remove(eligible)}
        >
          Delete all inactive artwork
        </EditorButton>
      </div>
      {progress && (
        <p role="status" className="text-sm">
          Cleaning up artwork · {progress.done} of {progress.total} checked
        </p>
      )}
      {summary && (
        <p role="status" className="text-sm">
          {summary.removed} {summary.removed === 1 ? "version" : "versions"}{" "}
          removed.
          {summary.failed > 0 &&
            ` ${summary.failed} could not be fully cleaned up. Check the results below or refresh before retrying.`}
        </p>
      )}
      {inventory && !inventory.versions.length && (
        <p className="text-sm text-foreground-muted">
          No inactive artwork versions.
        </p>
      )}
      <ul className="divide-y divide-border-subtle">
        {inventory?.versions.map((version) => {
          const failure = failures[version.versionId];
          return (
            <li
              key={version.versionId}
              className="flex flex-wrap items-center gap-3 py-3 text-sm"
            >
              {version.previewUrl && (
                <PreviewImage
                  hero={version.purpose === "HERO_ART"}
                  className={
                    version.purpose === "HERO_ART" ? "max-w-28" : "w-12"
                  }
                  src={version.previewUrl}
                  title={`Inactive ${label(version)}`}
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{label(version)}</p>
                <p className="text-xs text-foreground-secondary">
                  {new Date(version.createdAt).toLocaleDateString()}
                  {version.knownBytes !== null &&
                    ` · ${artworkBytes(Number(version.knownBytes))}`}
                  {version.blocked
                    ? ` · ${blocked.get(version.blocked) ?? "Protected"}`
                    : version.state === "DELETING"
                      ? " · Cleanup can resume"
                      : " · Eligible for deletion"}
                  {version.expiresAt &&
                    version.state === "RETAINED" &&
                    ` until ${new Date(version.expiresAt).toLocaleDateString()}`}
                </p>
                {failure && (
                  <p className="text-xs text-danger">
                    {blocked.get(failure.code ?? "") ??
                      "This version could not be cleaned up."}
                  </p>
                )}
              </div>
              {version.blocked === null && (
                <EditorButton
                  variant="destructive"
                  disabled={disabled}
                  onClick={() => void remove([version])}
                >
                  {failure?.retryable || version.state === "DELETING"
                    ? "Retry deletion"
                    : "Delete"}
                </EditorButton>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
