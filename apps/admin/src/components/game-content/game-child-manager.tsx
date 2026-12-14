"use client";

import { useEffect, useRef, useState } from "react";
import { Badge, Button, Spinner } from "@townhawll/ui";
import type {
  GameChildDestination,
  GameChildReference,
} from "@townhawll/content/game-child-contracts";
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
}: {
  parentTitleId: string;
  initialChild?: GameChildReference | undefined;
  canCreate: boolean;
  canEdit: boolean;
  canPublish: boolean;
  canDelete: boolean;
  onDirtyChange: (dirty: boolean) => void;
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
  const lock = useRef(false);
  const loaded = useRef<string | undefined>(undefined);
  const dirty = Boolean(form && JSON.stringify(form) !== baseline);
  const editing = Boolean(child);
  const mayEdit = editing
    ? canEdit && !child?.deleted && child?.publicationStatus !== "ARCHIVED"
    : canCreate;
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
      </div>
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
