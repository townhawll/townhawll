"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Spinner, cn } from "@townhawll/ui";
import Link from "next/link";
import { MoreHorizontal, Plus, RefreshCw } from "lucide-react";
import type {
  GameChildDestination,
  GameChildInput,
  GameChildReference,
  RelatedGameReviewReason,
} from "@townhawll/content/game-child-contracts";
import type { RelatedGameDiscoveryResult } from "@townhawll/content/game-child-admin";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import type { gameChildView } from "@townhawll/content/game-child-admin";
import { readable } from "../catalogue/catalogue-fields";
import {
  GameChildFields,
  gameChildForm,
  parseGameChildForm,
  type GameChildForm,
} from "./game-child-fields";
import {
  destinationLabels,
  gameChildrenEndpoint,
  gameChildHref,
  gameContentRequest,
} from "./game-content-client";

type Child = NonNullable<ReturnType<typeof gameChildView>>;
type Summary = Pick<
  Child,
  "id" | "name" | "publicationStatus" | "reviewStatus"
> & { deletedAt: string | null };
type Listing = { items: Summary[]; hasMore: boolean };
type Action = "approve" | "publish" | "hide" | "archive" | "restore" | "delete";
type TabKey = GameChildDestination | "REVIEW";

const tabs: {
  key: TabKey;
  label: string;
  singular: string;
  empty: string;
}[] = [
  {
    key: "GAME_VERSION",
    label: "Versions",
    singular: "version",
    empty: "No versions in the catalogue on this page.",
  },
  {
    key: "GAME_EDITION",
    label: "Editions",
    singular: "edition",
    empty: "No editions in the catalogue on this page.",
  },
  {
    key: "GAME_ADD_ON",
    label: "DLC",
    singular: "DLC",
    empty: "No DLC in the catalogue on this page.",
  },
  {
    key: "REVIEW",
    label: "Needs review",
    singular: "item",
    empty: "No provider items require classification review.",
  },
];

const actions: Record<Action, string> = {
  approve: "Approve review",
  publish: "Publish",
  hide: "Hide",
  archive: "Archive",
  restore: "Restore",
  delete: "Delete",
};

const reviewReasons: Record<RelatedGameReviewReason, string> = {
  PARENT_EVIDENCE_REQUIRED:
    "Provider did not confirm a direct parent relationship for this entry.",
  POSSIBLE_COMMERCIAL_PRODUCT:
    "Provider name or metadata suggests a commercial bundle or currency pack.",
  CONFLICTING_PARENT: "Provider links point to more than one parent game.",
  CONFLICTING_EVIDENCE: "Provider metadata and relationship links conflict.",
  EXPANSION_SCOPE:
    "Provider did not distinguish between a minor DLC and an independent expansion.",
  INSUFFICIENT_EVIDENCE:
    "Provider metadata is insufficient to classify automatically.",
};

function releaseLabel(value: GameChildInput["release"]) {
  if (!value) return null;
  if (value.precision === "DAY") return value.date;
  if (value.precision === "MONTH")
    return `${value.year}-${String(value.month).padStart(2, "0")}`;
  if (value.precision === "QUARTER") return `${value.year} Q${value.quarter}`;
  return String(value.year);
}

function lifecycleSummary(child: Child): {
  statusText: string;
  nextStepText: string;
  primaryAction: Action | null;
} {
  if (child.deleted)
    return {
      statusText: "Deleted",
      nextStepText: "Restore this item to make it editable again.",
      primaryAction: "restore",
    };
  if (child.publicationStatus === "ARCHIVED")
    return {
      statusText: "Archived",
      nextStepText: "Restore this item to return it to draft status.",
      primaryAction: "restore",
    };
  if (child.publicationStatus === "HIDDEN")
    return {
      statusText: "Hidden",
      nextStepText: "Restore this item to return it to draft status.",
      primaryAction: "restore",
    };
  if (child.publicationStatus === "PUBLISHED")
    return {
      statusText: "Published",
      nextStepText:
        "Visible on the public site when the parent game is published.",
      primaryAction: null,
    };
  if (child.reviewStatus === "APPROVED")
    return {
      statusText: "Approved · Ready to publish",
      nextStepText:
        "Editorial review is approved. Publish to make it eligible for public display (when the parent game is published).",
      primaryAction: "publish",
    };
  return {
    statusText: "Draft · Needs review",
    nextStepText:
      "Saved as a draft. Editorial approval is required before publishing.",
    primaryAction: "approve",
  };
}

export function GameChildManager({
  parentTitleId,
  initialChild,
  canCreate,
  canEdit,
  canPublish,
  canDelete,
  onDirtyChange,
  onNavigateToRelationships,
}: {
  parentTitleId: string;
  initialChild?: GameChildReference | undefined;
  canCreate: boolean;
  canEdit: boolean;
  canPublish: boolean;
  canDelete: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onNavigateToRelationships?: (() => void) | undefined;
}) {
  const [activeTab, setActiveTab] = useState<TabKey>(
    initialChild?.destination ?? "GAME_VERSION",
  );
  const destination: GameChildDestination =
    activeTab === "REVIEW" ? "GAME_VERSION" : activeTab;

  const [selected, setSelected] = useState(initialChild?.id);
  const [list, setList] = useState<Listing>();
  const [page, setPage] = useState(1);
  const [generation, setGeneration] = useState(0);
  const [detailVersion, setDetailVersion] = useState(0);
  const [includeDeleted, setIncludeDeleted] = useState(Boolean(initialChild));
  const [child, setChild] = useState<Child>();
  const [form, setForm] = useState<GameChildForm>();
  const [baseline, setBaseline] = useState("");
  const [busy, setBusy] = useState(false);
  const [listError, setListError] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [discovery, setDiscovery] = useState<RelatedGameDiscoveryResult>();
  const [discovering, setDiscovering] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string>();
  const [ignoredReviewKeys, setIgnoredReviewKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const lock = useRef(false);
  const discoveryInFlight = useRef(false);
  const loaded = useRef<string | undefined>(undefined);
  const dirty = Boolean(form && JSON.stringify(form) !== baseline);
  const editing = Boolean(child);
  const mayEdit = editing
    ? canEdit && !child?.deleted && child?.publicationStatus !== "ARCHIVED"
    : canCreate;

  async function discoverRelated() {
    if (discoveryInFlight.current) return;
    discoveryInFlight.current = true;
    setDiscovering(true);
    setDiscoveryError(undefined);
    try {
      const result = await gameContentRequest<RelatedGameDiscoveryResult>(
        gameChildrenEndpoint,
        { action: "discoverRelated", parentTitleId },
      );
      setDiscovery(result);
    } catch (cause) {
      setDiscoveryError(
        cause instanceof Error
          ? cause.message
          : "Related provider content could not be loaded.",
      );
    } finally {
      discoveryInFlight.current = false;
      setDiscovering(false);
    }
  }

  function matchHref(match: RelatedGameDiscoveryResult["matches"][number]) {
    if (match.destination === "TITLE")
      return `/content/catalogue/${encodeURIComponent(match.id)}`;
    if (
      match.parentTitleId &&
      (match.destination === "GAME_VERSION" ||
        match.destination === "GAME_EDITION" ||
        match.destination === "GAME_ADD_ON")
    )
      return gameChildHref(match.parentTitleId, {
        destination: match.destination,
        id: match.id,
      });
    return undefined;
  }

  function candidateMatches(candidateId: string) {
    const candidate = discovery?.candidates.find(
      ({ id }) => id === candidateId,
    );
    if (!candidate) return [];
    const keys = new Set(
      candidate.claims.map(({ identity }) => providerIdentityKey(identity)),
    );
    return (discovery?.matches ?? []).filter(({ key }) => keys.has(key));
  }

  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (activeTab === "REVIEW") return;
    const abort = new AbortController();
    gameContentRequest<Listing>(
      gameChildrenEndpoint,
      {
        action: "list",
        parentTitleId,
        input: { destination: activeTab, page, includeDeleted },
      },
      abort.signal,
    )
      .then((data) => {
        if (!abort.signal.aborted) {
          setList(data);
          setListError(undefined);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setListError("Could not load game content.");
      });
    return () => abort.abort();
  }, [parentTitleId, activeTab, page, includeDeleted, generation]);

  function receive(row: Child) {
    loaded.current = row.id;
    const values = gameChildForm(row.destination, row.edits);
    setChild(row);
    setForm(values);
    setBaseline(JSON.stringify(values));
  }

  useEffect(() => {
    if (!selected || loaded.current === selected || activeTab === "REVIEW")
      return;
    const abort = new AbortController();
    gameContentRequest<Child>(
      gameChildrenEndpoint,
      {
        action: "get",
        parentTitleId,
        input: { destination: activeTab, id: selected },
      },
      abort.signal,
    )
      .then((row) => {
        if (!abort.signal.aborted) receive(row);
      })
      .catch((cause: unknown) => {
        if (!abort.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load this item.",
          );
      });
    return () => abort.abort();
  }, [parentTitleId, activeTab, selected, detailVersion]);

  function mayLeave() {
    return (
      !busy &&
      (!dirty || window.confirm("Discard your unsaved game content changes?"))
    );
  }
  function clear() {
    loaded.current = undefined;
    setChild(undefined);
    setForm(undefined);
    setBaseline("");
    setError(undefined);
    setNotice(undefined);
  }
  function open(id: string) {
    if (selected === id || !mayLeave()) return;
    clear();
    setSelected(id);
  }

  async function mutate(action: "save" | Action) {
    if (lock.current || !form) return;
    setError(undefined);
    setNotice(undefined);
    const parsed = parseGameChildForm(form);
    if (action === "save" && !parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        `Check ${issue?.path.join(" → ") || "the form"}. ${issue?.message ?? ""}`,
      );
      return;
    }
    if (
      action === "delete" &&
      !window.confirm(
        "Delete this game content? It can be restored from Deleted items.",
      )
    )
      return;
    lock.current = true;
    setBusy(true);
    try {
      const reference = child && {
        id: child.id,
        destination: child.destination,
        revision: child.revision,
      };
      const row = await gameContentRequest<Child>(gameChildrenEndpoint, {
        parentTitleId,
        ...(action === "save"
          ? reference
            ? { action: "edit", input: { ...reference, edits: parsed.data } }
            : { action: "create", input: parsed.data }
          : { action: "transition", input: { ...reference, action } }),
      });
      receive(row);
      setSelected(row.id);
      setGeneration((next) => next + 1);
      setNotice(
        action === "save"
          ? "Saved. Review is required before publishing."
          : "Status updated.",
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The request failed. Your edits remain on the page.",
      );
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  const available: Action[] = [];
  if (child?.deleted || child?.publicationStatus === "ARCHIVED") {
    if (canDelete) available.push("restore");
  } else if (child) {
    if (child.publicationStatus === "DRAFT" && canPublish)
      available.push(child.reviewStatus === "APPROVED" ? "publish" : "approve");
    if (child.publicationStatus === "PUBLISHED" && canPublish)
      available.push("hide");
    if (child.publicationStatus === "HIDDEN" && canDelete)
      available.push("restore");
    if (canDelete) available.push("archive", "delete");
  }

  const lifecycle = child ? lifecycleSummary(child) : null;
  const primaryAction =
    lifecycle?.primaryAction && available.includes(lifecycle.primaryAction)
      ? lifecycle.primaryAction
      : null;
  const secondaryActions = available.filter(
    (action) => action !== primaryAction,
  );

  const discoveryCandidatesForTab = useMemo(
    () =>
      activeTab === "REVIEW"
        ? []
        : (discovery?.candidates ?? []).filter(
            (candidate) => candidate.proposed.destination === activeTab,
          ),
    [activeTab, discovery?.candidates],
  );

  const pendingReviewItems = useMemo(
    () =>
      (discovery?.needsReview ?? []).filter(
        (item) => !ignoredReviewKeys.has(providerIdentityKey(item.identity)),
      ),
    [discovery?.needsReview, ignoredReviewKeys],
  );

  const activeTabMeta = tabs.find((tab) => tab.key === activeTab)!;

  return (
    <section className="space-y-4" aria-label="Versions, Editions & DLC">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Game content categories"
          className="flex flex-wrap gap-1"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            const suggestionCount =
              tab.key === "REVIEW"
                ? pendingReviewItems.length
                : (discovery?.candidates.filter(
                    (c) => c.proposed.destination === tab.key,
                  ).length ?? 0);
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={busy}
                onClick={() => {
                  if (activeTab === tab.key || !mayLeave()) return;
                  clear();
                  if (tab.key !== "REVIEW") setList(undefined);
                  setSelected(undefined);
                  setActiveTab(tab.key);
                  setPage(1);
                }}
                className={cn(
                  "cursor-pointer rounded-sm px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50",
                  active
                    ? "bg-accent text-accent-foreground font-medium"
                    : "text-foreground-secondary hover:bg-surface-2 hover:text-foreground",
                )}
              >
                {tab.label}
                {discovery && suggestionCount > 0 && (
                  <span className="ml-1.5 text-xs opacity-80">
                    {" "}
                    ({suggestionCount})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canCreate && activeTab !== "REVIEW" && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                if (!mayLeave()) return;
                clear();
                setSelected(undefined);
                const values = gameChildForm(destination);
                setForm(values);
                setBaseline(JSON.stringify(values));
              }}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Add {activeTabMeta.singular} manually
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy || discovering}
            onClick={() => void discoverRelated()}
          >
            {discovering ? (
              <Spinner className="size-3.5" />
            ) : (
              <RefreshCw className="size-3.5" aria-hidden="true" />
            )}
            {discovering
              ? "Discovering…"
              : discovery
                ? "Refresh results"
                : "Find provider content"}
          </Button>
        </div>
      </div>

      {discoveryError && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <p className="text-sm text-danger">{discoveryError}</p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy || discovering}
            onClick={() => void discoverRelated()}
          >
            Try again
          </Button>
        </div>
      )}

      {activeTab !== "REVIEW" ? (
        <div
          role="tabpanel"
          aria-label={activeTabMeta.label}
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              Existing catalogue {activeTabMeta.label.toLowerCase()}
            </h3>
            {canDelete && (
              <label className="inline-flex items-center gap-2 text-xs text-foreground-secondary">
                <input
                  type="checkbox"
                  checked={includeDeleted}
                  onChange={(event) => {
                    setList(undefined);
                    setIncludeDeleted(event.target.checked);
                    setPage(1);
                  }}
                />
                Include deleted items
              </label>
            )}
          </div>

          {listError ? (
            <div className="flex items-center gap-2">
              <p role="alert" className="text-sm text-danger">
                {listError}
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setListError(undefined);
                  setGeneration((next) => next + 1);
                }}
              >
                Retry
              </Button>
            </div>
          ) : !list ? (
            <p role="status" className="text-sm text-foreground-secondary">
              Loading game content…
            </p>
          ) : !list.items.length ? (
            <p className="text-sm text-foreground-muted">
              {activeTabMeta.empty}
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle rounded-lg border border-border-default">
              {list.items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => open(item.id)}
                    disabled={busy}
                    aria-current={selected === item.id || undefined}
                    className="flex w-full flex-wrap items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-surface-2 aria-current:bg-surface-2"
                  >
                    <span className="mr-auto font-medium">{item.name}</span>
                    <Badge
                      variant={
                        item.publicationStatus === "PUBLISHED" &&
                        !item.deletedAt
                          ? "success"
                          : "neutral"
                      }
                    >
                      {item.deletedAt
                        ? "Deleted"
                        : readable(item.publicationStatus)}
                    </Badge>
                    <span className="text-xs text-foreground-secondary">
                      {readable(item.reviewStatus)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {list && (page > 1 || list.hasMore) && (
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={page === 1}
                onClick={() => {
                  setList(undefined);
                  setPage(page - 1);
                }}
              >
                Previous
              </Button>
              <span className="text-xs text-foreground-secondary">
                Page {page}
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={!list.hasMore}
                onClick={() => {
                  setList(undefined);
                  setPage(page + 1);
                }}
              >
                Next
              </Button>
            </div>
          )}

          {selected && !form && !error && (
            <p role="status" className="text-sm text-foreground-secondary">
              Loading item…
            </p>
          )}

          {form && (
            <section
              className="space-y-4 rounded-lg border border-border-default bg-surface-1 p-4"
              aria-label={child ? child.name : "New game content"}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h4 className="font-medium">
                    {child?.name ??
                      `New ${destinationLabels[destination].toLowerCase()}`}
                  </h4>
                  {lifecycle && (
                    <p className="mt-0.5 text-xs text-foreground-secondary">
                      {lifecycle.nextStepText}
                    </p>
                  )}
                </div>
                {lifecycle && <Badge>{lifecycle.statusText}</Badge>}
              </div>

              <GameChildFields
                form={form}
                parentTitleId={parentTitleId}
                isManual={!child || child.mappings.length === 0}
                disabled={busy || !mayEdit}
                onChange={setForm}
              />

              {child && child.mappings.length > 0 && (
                <div className="text-xs text-foreground-secondary">
                  <p className="font-medium">Provider mappings</p>
                  <ul>
                    {child.mappings.map(({ provider, providerId }) => (
                      <li key={`${provider}:${providerId}`}>
                        {provider} · {providerId}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
                {mayEdit && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || (editing && !dirty)}
                    onClick={() => void mutate("save")}
                  >
                    {editing ? "Save changes" : "Create draft"}
                  </Button>
                )}
                {primaryAction && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy || dirty}
                    onClick={() => void mutate(primaryAction)}
                  >
                    {actions[primaryAction]}
                  </Button>
                )}
                {secondaryActions.length > 0 && (
                  <details className="relative">
                    <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-sm border border-border-default bg-surface-2 px-3 text-[13px] font-medium text-foreground hover:bg-surface-hover">
                      <MoreHorizontal className="size-3.5" aria-hidden="true" />
                      More actions
                    </summary>
                    <div className="mt-1 flex flex-wrap gap-1.5 rounded-md border border-border-default bg-surface-1 p-2">
                      {secondaryActions.map((action) => (
                        <Button
                          key={action}
                          size="sm"
                          variant={
                            action === "delete" ? "destructive" : "ghost"
                          }
                          disabled={busy || dirty}
                          onClick={() => void mutate(action)}
                        >
                          {actions[action]}
                        </Button>
                      ))}
                    </div>
                  </details>
                )}
                {busy && <Spinner className="size-4" />}
                {dirty && (
                  <span className="text-xs text-foreground-secondary">
                    Unsaved changes
                  </span>
                )}
              </div>
            </section>
          )}

          {discovery && (
            <section
              className="space-y-2 border-t border-border-subtle pt-4"
              aria-label="Provider suggestions"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  Provider suggestions (not yet in catalogue)
                </h3>
                <p className="text-xs text-foreground-muted">
                  Imports through the standalone editorial workflow to preserve
                  provider identity ownership.
                </p>
              </div>
              {discoveryCandidatesForTab.length ? (
                <ul className="divide-y divide-border-subtle rounded-md border border-border-subtle">
                  {discoveryCandidatesForTab.map((candidate) => {
                    const matches = candidateMatches(candidate.id);
                    const release = releaseLabel(candidate.proposed.release);
                    return (
                      <li
                        key={candidate.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-medium">
                            {candidate.proposed.name}
                          </p>
                          <p className="text-xs text-foreground-secondary">
                            {[
                              candidate.providerCategory ??
                                readable(candidate.proposed.destination),
                              release,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          {matches.map((match) => {
                            const href = matchHref(match);
                            return (
                              <p
                                key={match.key}
                                className="mt-1 text-xs text-warning"
                              >
                                {match.deleted
                                  ? "Mapped to a deleted record."
                                  : `Already in catalogue (${readable(match.destination)}: ${match.name}).`}
                                {href && (
                                  <>
                                    {" "}
                                    <Link className="underline" href={href}>
                                      View record
                                    </Link>
                                  </>
                                )}
                              </p>
                            );
                          })}
                        </div>
                        {matches.length === 0 && (
                          <Link
                            className="text-xs font-medium text-accent-hover underline"
                            href={`/content/new?type=GAME&id=${encodeURIComponent(candidate.id)}`}
                          >
                            Review &amp; import
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-foreground-muted">
                  No provider suggestions for{" "}
                  {activeTabMeta.label.toLowerCase()}.
                </p>
              )}
            </section>
          )}
        </div>
      ) : (
        <div role="tabpanel" aria-label="Needs review" className="space-y-3">
          {!discovery ? (
            <p className="text-sm text-foreground-muted">
              Click &ldquo;Find provider content&rdquo; to check for related
              provider items needing review.
            </p>
          ) : !pendingReviewItems.length ? (
            <p className="text-sm text-foreground-muted">
              {activeTabMeta.empty}
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle rounded-md border border-border-subtle">
              {pendingReviewItems.map((item) => {
                const key = providerIdentityKey(item.identity);
                const match = discovery.matches.find((row) => row.key === key);
                const href = match ? matchHref(match) : undefined;
                const isCommercial =
                  item.reason === "POSSIBLE_COMMERCIAL_PRODUCT";
                return (
                  <li key={key} className="space-y-1.5 px-3 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-medium">
                          {item.name}
                        </p>
                        <p className="text-xs text-foreground-secondary">
                          {item.providerCategory ?? "Related item"} ·{" "}
                          {reviewReasons[item.reason]}
                        </p>
                      </div>
                      {!match && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setIgnoredReviewKeys((current) =>
                              new Set(current).add(key),
                            )
                          }
                        >
                          Ignore
                        </Button>
                      )}
                    </div>
                    {match ? (
                      <p className="text-xs text-warning">
                        {match.deleted
                          ? "Mapped to a deleted record."
                          : `Already in catalogue (${readable(match.destination)}: ${match.name}).`}
                        {href && (
                          <>
                            {" "}
                            <Link className="underline" href={href}>
                              View record
                            </Link>
                          </>
                        )}
                      </p>
                    ) : isCommercial ? (
                      <p className="text-xs text-foreground-muted">
                        Suspected commercial bundle or currency pack. Leave
                        unimported or ignore.
                      </p>
                    ) : (
                      <p className="text-xs text-foreground-muted">
                        Requires standalone editorial review before importing.{" "}
                        <Link
                          className="text-accent-hover underline"
                          href={`/content/new?type=GAME&id=${encodeURIComponent(item.identity.id)}`}
                        >
                          Review &amp; import
                        </Link>
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {ignoredReviewKeys.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-foreground-muted">
              <span>
                {ignoredReviewKeys.size}{" "}
                {ignoredReviewKeys.size === 1 ? "suggestion" : "suggestions"}{" "}
                ignored in this session.
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setIgnoredReviewKeys(new Set())}
              >
                Show ignored
              </Button>
            </div>
          )}
        </div>
      )}

      {discovery && discovery.independent.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-1 px-3 py-2 text-xs text-foreground-secondary">
          <span>
            {discovery.independent.length} related independent{" "}
            {discovery.independent.length === 1 ? "title" : "titles"} found;
            manage independent titles in Relationships.
          </span>
          {onNavigateToRelationships && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={onNavigateToRelationships}
            >
              Open Relationships
            </Button>
          )}
        </div>
      )}

      {discovery &&
        (discovery.truncated ||
          discovery.reverseUnavailable ||
          discovery.unavailableIds.length > 0 ||
          discovery.steamUnavailable.length > 0 ||
          discovery.steamDeferred.length > 0) && (
          <div className="space-y-1 text-xs text-foreground-muted">
            {discovery.truncated && <p>Some related results were omitted.</p>}
            {discovery.reverseUnavailable && (
              <p>Provider reverse relationships were unavailable.</p>
            )}
            {discovery.unavailableIds.length > 0 && (
              <p>
                {discovery.unavailableIds.length} provider records could not be
                loaded.
              </p>
            )}
            {discovery.steamUnavailable.length > 0 && (
              <p>
                Steam metadata is unavailable for{" "}
                {discovery.steamUnavailable.length} candidate(s).
              </p>
            )}
            {discovery.steamDeferred.length > 0 && (
              <p>
                Steam lookup was deferred for {discovery.steamDeferred.length}{" "}
                candidate(s).
              </p>
            )}
          </div>
        )}

      {notice && (
        <p className="text-sm text-success" role="status">
          {notice}
        </p>
      )}
      {error && (
        <div className="flex items-center gap-2">
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
          {selected && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (!mayLeave()) return;
                clear();
                setDetailVersion((next) => next + 1);
              }}
            >
              Reload item
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
