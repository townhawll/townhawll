"use client";

import { useEffect, useRef, useState } from "react";
import { Badge, Button, Spinner } from "@townhawll/ui";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import type {
  GameChildDestination,
  GameChildReference,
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
const groups: { destination: GameChildDestination; label: string }[] = [
  { destination: "GAME_VERSION", label: "Versions" },
  { destination: "GAME_EDITION", label: "Editions" },
  { destination: "GAME_ADD_ON", label: "Add-ons" },
];
const actions: Record<Action, string> = {
  approve: "Approve review",
  publish: "Publish",
  hide: "Hide",
  archive: "Archive",
  restore: "Restore",
  delete: "Delete",
};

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
  const [destination, setDestination] = useState(
    initialChild?.destination ?? "GAME_VERSION",
  );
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
  const [providerForms, setProviderForms] = useState<
    Record<string, GameChildForm>
  >({});
  const [selectedProviderCandidates, setSelectedProviderCandidates] = useState<
    Set<string>
  >(new Set());
  const lock = useRef(false);
  const loaded = useRef<string | undefined>(undefined);
  const dirty = Boolean(form && JSON.stringify(form) !== baseline);
  const editing = Boolean(child);
  const mayEdit = editing
    ? canEdit && !child?.deleted && child?.publicationStatus !== "ARCHIVED"
    : canCreate;

  async function discoverRelated() {
    if (discovering) return;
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
      setDiscovering(false);
    }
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
    const abort = new AbortController();
    gameContentRequest<Listing>(
      gameChildrenEndpoint,
      {
        action: "list",
        parentTitleId,
        input: { destination, page, includeDeleted },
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
  }, [parentTitleId, destination, page, includeDeleted, generation]);

  function receive(row: Child) {
    loaded.current = row.id;
    const values = gameChildForm(row.destination, row.edits);
    setChild(row);
    setForm(values);
    setBaseline(JSON.stringify(values));
  }

  useEffect(() => {
    if (!selected || loaded.current === selected) return;
    const abort = new AbortController();
    gameContentRequest<Child>(
      gameChildrenEndpoint,
      {
        action: "get",
        parentTitleId,
        input: { destination, id: selected },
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
  }, [parentTitleId, destination, selected, detailVersion]);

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
  return (
    <section className="space-y-4" aria-label="Versions & Additional Content">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1" aria-label="Game content types">
          {groups.map((group) => (
            <Button
              key={group.destination}
              variant={
                destination === group.destination ? "secondary" : "ghost"
              }
              size="sm"
              aria-pressed={destination === group.destination}
              disabled={busy}
              onClick={() => {
                if (destination === group.destination || !mayLeave()) return;
                clear();
                setList(undefined);
                setSelected(undefined);
                setDestination(group.destination);
                setPage(1);
              }}
            >
              {group.label}
            </Button>
          ))}
        </div>
        {canCreate && (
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
            Add {destinationLabels[destination].toLowerCase()}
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
              ? "Refresh provider"
              : "Import from provider"}
        </Button>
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
      {discovery && (
        <section
          className="space-y-3 border-t border-border-subtle pt-3"
          aria-label="Related provider content"
        >
          <h3 className="text-sm font-semibold">Related provider content</h3>
          {selectedProviderCandidates.size > 0 && (
            <p className="text-xs text-warning" role="status">
              {selectedProviderCandidates.size} candidate
              {selectedProviderCandidates.size === 1 ? "" : "s"} selected for
              review. They cannot be created here because the existing child
              create action does not attach provider identities.
            </p>
          )}
          {discovery.candidates.filter((candidate) =>
            candidate.destinations.includes(destination),
          ).length ? (
            <ul className="divide-y divide-border-subtle">
              {discovery.candidates
                .filter((candidate) =>
                  candidate.destinations.includes(destination),
                )
                .map((candidate) => {
                  const matches = candidateMatches(candidate.id);
                  const form =
                    providerForms[candidate.id] ??
                    gameChildForm(
                      candidate.proposed.destination,
                      candidate.proposed,
                    );
                  return (
                    <li key={candidate.id} className="space-y-2 py-3">
                      <div className="flex flex-wrap items-start gap-3">
                        <label className="flex min-w-0 flex-1 items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-1 size-4 accent-accent"
                            checked={selectedProviderCandidates.has(
                              candidate.id,
                            )}
                            disabled={busy || matches.length > 0}
                            onChange={(event) =>
                              setSelectedProviderCandidates((current) => {
                                const next = new Set(current);
                                if (event.target.checked)
                                  next.add(candidate.id);
                                else next.delete(candidate.id);
                                return next;
                              })
                            }
                            aria-label={`Select ${candidate.proposed.name}`}
                          />
                          <span className="min-w-0">
                            <span className="block break-words text-sm font-medium">
                              {candidate.proposed.name}
                            </span>
                            <span className="block text-xs text-foreground-secondary">
                              {candidate.providerCategory ??
                                readable(candidate.proposed.destination)}
                              {candidate.requiresClassification
                                ? " · classification needs review"
                                : ""}
                            </span>
                          </span>
                        </label>
                        <span className="text-xs text-foreground-muted">
                          {matches.length
                            ? "Already imported or identity conflict"
                            : "Provider candidate"}
                        </span>
                      </div>
                      {matches.map((match) => {
                        const href =
                          match.destination === "TITLE"
                            ? `/content/catalogue/${encodeURIComponent(match.id)}`
                            : match.parentTitleId &&
                                (match.destination === "GAME_VERSION" ||
                                  match.destination === "GAME_EDITION" ||
                                  match.destination === "GAME_ADD_ON")
                              ? gameChildHref(match.parentTitleId, {
                                  destination: match.destination,
                                  id: match.id,
                                })
                              : undefined;
                        return (
                          <p
                            key={match.key}
                            className="ml-6 text-xs text-warning"
                          >
                            {match.deleted
                              ? "Provider identity is mapped to a deleted record."
                              : `Identity is already mapped to ${readable(match.destination)} ${match.name}.`}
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
                      <details className="ml-6">
                        <summary className="cursor-pointer text-xs text-accent-hover">
                          Review suggested metadata
                        </summary>
                        <div className="mt-3 space-y-3">
                          <GameChildFields
                            form={form}
                            parentTitleId={parentTitleId}
                            disabled={busy}
                            onChange={(next) =>
                              setProviderForms((current) => ({
                                ...current,
                                [candidate.id]: next,
                              }))
                            }
                          />
                          {candidate.requiresClassification && (
                            <p className="text-xs text-warning">
                              This provider classification is ambiguous and
                              requires an editorial reason before import.
                            </p>
                          )}
                          {matches.length === 0 && (
                            <div className="space-y-2">
                              <p className="text-xs text-warning">
                                This editor cannot add provider-backed records
                                safely: the child create action accepts metadata
                                only and cannot claim this provider identity.
                              </p>
                              <Link
                                className="text-xs text-accent-hover underline"
                                href={`/content/new?type=GAME&id=${encodeURIComponent(candidate.id)}`}
                              >
                                Continue in provider editorial import
                              </Link>
                            </div>
                          )}
                        </div>
                      </details>
                    </li>
                  );
                })}
            </ul>
          ) : (
            <p className="text-sm text-foreground-secondary">
              No provider candidates for{" "}
              {groups
                .find((group) => group.destination === destination)
                ?.label.toLowerCase()}
              .
            </p>
          )}
          {discovery.independent.length > 0 && (
            <div className="space-y-2 border-t border-border-subtle pt-3">
              <h4 className="text-sm font-medium">
                Related independent titles
              </h4>
              <ul className="space-y-2">
                {discovery.independent.map((item) => {
                  const key = providerIdentityKey(item.identity);
                  const match = discovery.matches.find(
                    (row) => row.key === key,
                  );
                  const href = match
                    ? match.destination === "TITLE"
                      ? `/content/catalogue/${encodeURIComponent(match.id)}`
                      : match.parentTitleId &&
                          (match.destination === "GAME_VERSION" ||
                            match.destination === "GAME_EDITION" ||
                            match.destination === "GAME_ADD_ON")
                        ? gameChildHref(match.parentTitleId, {
                            destination: match.destination,
                            id: match.id,
                          })
                        : undefined
                    : undefined;
                  return (
                    <li
                      key={key}
                      className="flex flex-wrap items-baseline gap-2 text-sm"
                    >
                      <span className="font-medium">{item.name}</span>
                      {match ? (
                        <>
                          <span className="text-xs text-warning">
                            Already mapped to {readable(match.destination)}.
                          </span>
                          {href && (
                            <Link className="text-xs underline" href={href}>
                              View record
                            </Link>
                          )}
                          {match.destination === "TITLE" &&
                            onNavigateToRelationships && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={onNavigateToRelationships}
                              >
                                Review relationship
                              </Button>
                            )}
                        </>
                      ) : (
                        <Link
                          className="text-xs text-accent-hover underline"
                          href={`/content/new?type=GAME&id=${encodeURIComponent(item.identity.id)}`}
                        >
                          Start separate game import
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {(discovery.truncated ||
            discovery.reverseUnavailable ||
            discovery.unavailableIds.length > 0 ||
            discovery.steamUnavailable.length > 0 ||
            discovery.steamDeferred.length > 0) && (
            <div className="space-y-1 text-xs text-foreground-muted">
              {discovery.truncated && <p>Some related results were omitted.</p>}
              {discovery.reverseUnavailable && (
                <p>Reverse provider relationships were unavailable.</p>
              )}
              {discovery.unavailableIds.length > 0 && (
                <p>
                  {discovery.unavailableIds.length} provider records could not
                  be loaded.
                </p>
              )}
              {discovery.steamUnavailable.length > 0 && (
                <p>
                  Steam metadata is unavailable for{" "}
                  {discovery.steamUnavailable.length} candidates.
                </p>
              )}
              {discovery.steamDeferred.length > 0 && (
                <p>
                  Steam lookup was deferred for {discovery.steamDeferred.length}{" "}
                  candidates.
                </p>
              )}
            </div>
          )}
        </section>
      )}
      {canDelete && (
        <label className="inline-flex items-center gap-2 text-sm text-foreground-secondary">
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
        <p className="text-sm text-foreground-secondary">
          No{" "}
          {groups
            .find((group) => group.destination === destination)
            ?.label.toLowerCase()}{" "}
          on this page.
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
                    item.publicationStatus === "PUBLISHED" && !item.deletedAt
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
          <span className="text-xs text-foreground-secondary">Page {page}</span>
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
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="mr-auto font-medium">
              {child?.name ??
                `New ${destinationLabels[destination].toLowerCase()}`}
            </h3>
            {child && (
              <Badge>
                {child.deleted
                  ? "Deleted"
                  : `${readable(child.publicationStatus)} · ${readable(child.reviewStatus)}`}
              </Badge>
            )}
          </div>
          <GameChildFields
            form={form}
            parentTitleId={parentTitleId}
            disabled={busy || !mayEdit}
            onChange={setForm}
          />
          {child && (
            <div className="text-xs text-foreground-secondary">
              <p className="font-medium">Provider mappings</p>
              {child.mappings.length ? (
                <ul>
                  {child.mappings.map(({ provider, providerId }) => (
                    <li key={`${provider}:${providerId}`}>
                      {provider} · {providerId}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No provider mappings.</p>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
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
            {available.map((action) => (
              <Button
                key={action}
                size="sm"
                variant={action === "delete" ? "destructive" : "secondary"}
                disabled={busy || dirty}
                onClick={() => void mutate(action)}
              >
                {actions[action]}
              </Button>
            ))}
            {busy && <Spinner className="size-4" />}
            {dirty && (
              <span className="self-center text-xs text-foreground-secondary">
                Unsaved changes
              </span>
            )}
          </div>
        </section>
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
      {notice && (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      )}
    </section>
  );
}
