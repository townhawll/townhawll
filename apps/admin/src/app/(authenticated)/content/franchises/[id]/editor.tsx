"use client";

import type { FranchiseMemberTitle } from "@townhawll/content/franchise-admin";
import {
  Badge,
  Button,
  buttonVariants,
  CollectionCoverPicker,
  CoverProcessingStatus,
  Input,
} from "@townhawll/ui";
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  GripVertical,
  Plus,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { AdminTable } from "@/components/admin/admin-results";
import type { franchiseAdmin } from "@townhawll/content/franchise-admin";
import { EditorialCover } from "../../collections/shared";
import { changeManagedCover } from "@/lib/change-managed-cover";
import {
  changeFranchise,
  refreshFranchise,
  searchFranchiseTitles,
} from "../actions";
import {
  FranchiseTypeSelect,
  franchiseTypeLabel,
  PosterThumbnail,
} from "../shared";

type Franchise = NonNullable<Awaited<ReturnType<typeof franchiseAdmin.get>>>;
type Confirmation =
  | { action: "archive" | "restore" | "delete" }
  | { action: "remove"; title: FranchiseMemberTitle };

const coverSizeFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 1,
});

function titleKind(title: FranchiseMemberTitle) {
  return title.isAnime
    ? "Anime"
    : title.kind === "GAME"
      ? "Game"
      : title.kind === "MOVIE"
        ? "Movie"
        : "Show";
}
function statusLabel(status: FranchiseMemberTitle["publicationStatus"]) {
  return status === "DRAFT"
    ? "Unpublished"
    : status[0] + status.slice(1).toLowerCase();
}

export function FranchiseEditor({
  initial,
  canEdit,
  canArchive,
  publicHref,
}: {
  initial: Franchise;
  canEdit: boolean;
  canArchive: boolean;
  publicHref: string;
}) {
  const [saved, setSaved] = useState(initial);
  const [order, setOrder] = useState(initial.titles);
  const [pending, start] = useTransition();
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string }>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const dragId = useRef<string | null>(null);
  const [dragged, setDragged] = useState<string>();
  const editable = canEdit && !saved.archived;
  const orderDirty = order.some(
    (title, index) => title.id !== saved.titles[index]?.id,
  );
  const [orderMessage, setOrderMessage] = useState("");
  const [coverVersion, setCoverVersion] = useState(0);
  const [cover, setCover] = useState<File | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [coverPreview, setCoverPreview] = useState<{
    source: string;
    url: string;
    size: number;
  }>();
  const [coverFeedback, setCoverFeedback] = useState<{
    text: string;
    error?: boolean;
  }>();
  const currentCover =
    coverPreview?.source === saved.coverUrl ? coverPreview : undefined;

  useEffect(() => {
    const source = saved.coverUrl;
    if (!source) return;
    const controller = new AbortController();
    let previewUrl: string | undefined;

    async function loadCover(source: string) {
      try {
        const response = await fetch(source, { signal: controller.signal });
        if (!response.ok) return;
        const image = await response.blob();
        if (controller.signal.aborted) return;
        previewUrl = URL.createObjectURL(image);
        setCoverPreview({ source, url: previewUrl, size: image.size });
      } catch {
        // Cover preview availability should not block editing franchise details.
      }
    }

    void loadCover(source);
    return () => {
      controller.abort();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [saved.coverUrl]);

  function saveCover(cancel = false) {
    if (pending || orderDirty || (!cancel && !cover && !removeCover)) return;
    const removing = removeCover || cancel;
    setCoverFeedback(undefined);
    start(async () => {
      const error = await changeManagedCover(
        `/api/admin-franchises/${encodeURIComponent(saved.id)}/cover${cancel ? "?cancel=1" : ""}`,
        removing ? undefined : (cover ?? undefined),
      );
      if (error) {
        setCoverFeedback({ text: error, error: true });
        return;
      }
      setCover(null);
      setRemoveCover(false);
      setCoverVersion((version) => version + 1);
      try {
        const franchise = await refreshFranchise(saved.id);
        if (!franchise) throw new Error("Franchise unavailable");
        setSaved(franchise);
        setOrder(franchise.titles);
        setCoverFeedback({
          text: cancel
            ? "Cover upload cancelled."
            : removing
              ? "Cover removed."
              : "Cover queued for processing.",
        });
      } catch {
        setCoverFeedback({
          text: "Cover saved. Reload the page to see the updated artwork.",
        });
      }
    });
  }

  function save(
    command: Record<string, unknown>,
    message: string,
    onSuccess?: () => void,
  ) {
    setFeedback(undefined);
    start(async () => {
      try {
        const result = await changeFranchise(saved.id, {
          ...command,
          revision: saved.revision,
        });
        if (!result.ok) {
          setFeedback({ ok: false, text: result.error });
          return;
        }
        setSaved(result.franchise);
        setOrder(result.franchise.titles);
        setOrderMessage("");
        setFeedback({ ok: true, text: message });
        onSuccess?.();
      } catch {
        setFeedback({ ok: false, text: "Could not save changes. Try again." });
      }
    });
  }

  function move(id: string, index: number) {
    const current = order.findIndex((item) => item.id === id);
    const title = order[current];
    if (!title || current === index || index < 0 || index >= order.length)
      return;
    const next = [...order];
    next.splice(current, 1);
    next.splice(index, 0, title);
    setOrder(next);
    setOrderMessage(`${title.title} moved to position ${index + 1}.`);
  }
  function confirm(next: Confirmation) {
    setConfirmation(next);
    confirmDialog.current?.showModal();
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            {saved.name}
          </h1>
          <div className="flex flex-wrap gap-2">
            <Badge variant="neutral">{franchiseTypeLabel(saved.type)}</Badge>
            {saved.archived && <Badge variant="warning">Archived</Badge>}
          </div>
        </div>
        {saved.hasPublicPage && (
          <Link
            href={publicHref}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ size: "sm", variant: "secondary" })}
          >
            Public page <ExternalLink aria-hidden="true" className="size-4" />
          </Link>
        )}
      </header>

      {feedback && (
        <div className="flex items-center gap-3 text-sm">
          <p
            role={feedback.ok ? "status" : "alert"}
            className={feedback.ok ? "text-success" : "text-danger"}
          >
            {feedback.text}
          </p>
          {!feedback.ok && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => window.location.reload()}
            >
              Reload
            </Button>
          )}
        </div>
      )}

      <section
        aria-labelledby="franchise-metadata"
        className="space-y-3 rounded-lg border border-border-default p-4"
      >
        <h2 id="franchise-metadata" className="font-semibold">
          Details
        </h2>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,24rem)]">
          {editable ? (
            <form
              className="max-w-xl space-y-3"
              key={JSON.stringify([saved.name, saved.description, saved.type])}
              action={(data) =>
                save(
                  {
                    action: "edit",
                    name: data.get("name"),
                    type: data.get("type"),
                    description: data.get("description"),
                  },
                  "Franchise details saved.",
                )
              }
            >
              <fieldset disabled={pending || orderDirty} className="space-y-3">
                <label className="grid gap-1.5 text-sm">
                  Name
                  <Input
                    name="name"
                    defaultValue={saved.name}
                    maxLength={150}
                    required
                  />
                </label>
                {saved.canChangeType ? (
                  <FranchiseTypeSelect value={saved.type} />
                ) : (
                  <div className="space-y-1 text-sm">
                    <input type="hidden" name="type" value={saved.type} />
                    <p>Relationship type</p>
                    <p className="text-foreground-secondary">
                      {franchiseTypeLabel(saved.type)} · Set by the provider
                    </p>
                  </div>
                )}
                <label className="grid gap-1.5 text-sm">
                  Description
                  <textarea
                    name="description"
                    defaultValue={saved.description ?? ""}
                    maxLength={2000}
                    rows={3}
                    className="rounded-md border border-border-default bg-background p-2 focus-visible:border-accent focus-visible:outline-none"
                  />
                </label>
                <Button type="submit" size="sm" variant="secondary">
                  Save details
                </Button>
              </fieldset>
            </form>
          ) : (
            <p className="whitespace-pre-wrap text-sm text-foreground-secondary">
              {saved.description || "No description."}
            </p>
          )}
          <div className="min-w-0 space-y-3">
            {editable ? (
              <>
                <CollectionCoverPicker
                  label="Franchise cover"
                  labelClassName="font-medium"
                  cover={cover}
                  currentCoverUrl={currentCover?.url}
                  removeCover={removeCover}
                  busy={pending || orderDirty}
                  onSelect={(file) => {
                    setCover(file);
                    if (file) setRemoveCover(false);
                    setCoverFeedback(undefined);
                  }}
                  onToggleRemove={() => {
                    setRemoveCover(!removeCover);
                    setCoverFeedback(undefined);
                  }}
                  renderPreview={(url) => <EditorialCover src={url} />}
                />
                <CoverProcessingStatus
                  endpoint={`/api/admin-franchises/${encodeURIComponent(saved.id)}/cover`}
                  version={coverVersion}
                  disabled={pending || orderDirty}
                  onCancel={() => saveCover(true)}
                  onReady={() => {
                    if (orderDirty) {
                      setCoverFeedback({
                        text: "Cover ready. Reload to see it.",
                      });
                      return;
                    }
                    start(async () => {
                      try {
                        const franchise = await refreshFranchise(saved.id);
                        if (!franchise) return;
                        setSaved(franchise);
                        setOrder(franchise.titles);
                        setCoverFeedback({ text: "Cover ready." });
                      } catch {
                        setCoverFeedback({
                          text: "Cover ready. Reload to see it.",
                        });
                      }
                    });
                  }}
                />
                {(cover || removeCover) && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending || orderDirty}
                    onClick={() => saveCover()}
                  >
                    {pending
                      ? "Saving…"
                      : removeCover
                        ? "Remove cover"
                        : saved.coverUrl
                          ? "Replace cover"
                          : "Upload cover"}
                  </Button>
                )}
              </>
            ) : (
              <EditorialCover src={currentCover?.url ?? null} />
            )}
            {currentCover && !cover && !removeCover && (
              <p className="text-xs text-foreground-secondary">
                Optimized size{" · "}
                {currentCover.size < 1000
                  ? `${coverSizeFormat.format(currentCover.size)} B`
                  : `${coverSizeFormat.format(currentCover.size / 1000)} KB`}
              </p>
            )}
            {coverFeedback && (
              <p
                role={coverFeedback.error ? "alert" : "status"}
                className={
                  coverFeedback.error
                    ? "text-sm text-danger"
                    : "text-sm text-foreground-secondary"
                }
              >
                {coverFeedback.text}
              </p>
            )}
          </div>
        </div>
      </section>

      <section
        aria-labelledby="franchise-members"
        className="space-y-3"
        aria-busy={pending}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="franchise-members" className="font-semibold">
            Associated titles{" "}
            <span className="ml-1 text-sm font-normal text-foreground-secondary">
              {saved.titles.length}
            </span>
          </h2>
          {editable && (
            <AddTitlesDialog
              franchiseId={saved.id}
              disabled={pending || orderDirty}
              pending={pending}
              onAdd={(ids, complete) =>
                save(
                  { action: "add", titleIds: ids },
                  "Titles added.",
                  complete,
                )
              }
            />
          )}
        </div>
        {editable && order.length > 1 && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-foreground-secondary">
            <p>
              Drag the handles or use the arrow buttons to change the order.
            </p>
            {orderDirty && (
              <>
                <Button
                  type="button"
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    save(
                      {
                        action: "reorder",
                        titleIds: order.map(({ id }) => id),
                      },
                      "Order saved.",
                    )
                  }
                >
                  {pending ? "Saving…" : "Save order"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    setOrder(saved.titles);
                    setOrderMessage("Order reset.");
                  }}
                >
                  Reset order
                </Button>
              </>
            )}
            <span role="status" className="sr-only">
              {orderMessage}
            </span>
          </div>
        )}
        <AdminTable
          headings={[
            "Position",
            "Title",
            "Type",
            "Release",
            "Publication",
            "Actions",
          ]}
          empty={order.length ? "" : "No titles are linked to this franchise."}
        >
          {order.map((title, index) => (
            <tr
              key={title.id}
              className={dragged === title.id ? "opacity-50" : undefined}
              onDragOver={(event) => {
                if (dragId.current && editable && !pending) {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }
              }}
              onDrop={(event) => {
                if (!dragId.current || !editable || pending) return;
                event.preventDefault();
                move(dragId.current, index);
                dragId.current = null;
                setDragged(undefined);
              }}
            >
              <td className="px-4 py-2">
                <div className="flex items-center gap-2 tabular-nums">
                  {editable && (
                    <span
                      draggable={!pending}
                      title="Drag to reorder"
                      className="cursor-grab text-foreground-muted"
                      onDragStart={(event) => {
                        dragId.current = title.id;
                        setDragged(title.id);
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", title.id);
                      }}
                      onDragEnd={() => {
                        dragId.current = null;
                        setDragged(undefined);
                      }}
                    >
                      <GripVertical aria-hidden="true" className="size-4" />
                    </span>
                  )}
                  {index + 1}
                </div>
              </td>
              <td className="px-4 py-2">
                <Link
                  href={`/content/catalogue/${encodeURIComponent(title.id)}`}
                  className="flex items-center gap-3 font-medium hover:underline"
                >
                  <PosterThumbnail src={title.artworkUrl} /> {title.title}
                </Link>
              </td>
              <td className="px-4 py-2">{titleKind(title)}</td>
              <td className="px-4 py-2 tabular-nums">
                {title.releaseDate ?? title.releaseYear ?? "—"}
              </td>
              <td className="px-4 py-2">
                <Badge
                  variant={
                    title.publicationStatus === "PUBLISHED"
                      ? "success"
                      : "neutral"
                  }
                >
                  {statusLabel(title.publicationStatus)}
                </Badge>
              </td>
              <td className="px-4 py-2">
                {editable && (
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Move ${title.title} up`}
                      disabled={pending || index === 0}
                      onClick={() => move(title.id, index - 1)}
                    >
                      <ArrowUp className="size-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Move ${title.title} down`}
                      disabled={pending || index === order.length - 1}
                      onClick={() => move(title.id, index + 1)}
                    >
                      <ArrowDown className="size-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${title.title} from franchise`}
                      disabled={pending || orderDirty}
                      onClick={() => confirm({ action: "remove", title })}
                    >
                      <X className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </AdminTable>
      </section>

      {canArchive && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
          <p className="text-sm text-foreground-secondary">
            {saved.archived
              ? "Restore this franchise to make it available again."
              : "Archiving hides this franchise from the public catalogue."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={pending || orderDirty}
              onClick={() =>
                confirm({ action: saved.archived ? "restore" : "archive" })
              }
            >
              {saved.archived ? "Restore franchise" : "Archive franchise"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pending || orderDirty}
              onClick={() => confirm({ action: "delete" })}
            >
              Permanently delete
            </Button>
          </div>
        </div>
      )}

      <dialog
        ref={confirmDialog}
        aria-labelledby="franchise-confirm"
        className="m-auto w-[min(28rem,calc(100%-2rem))] space-y-4 rounded-xl border border-border-default bg-surface-1 p-5 text-foreground backdrop:bg-black/65"
      >
        {confirmation && (
          <>
            <h2 id="franchise-confirm" className="text-lg font-semibold">
              {confirmation.action === "delete"
                ? "Permanently delete franchise?"
                : confirmation.action === "remove"
                  ? "Remove associated title?"
                  : confirmation.action === "archive"
                    ? "Archive franchise?"
                    : "Restore franchise?"}
            </h2>
            <p className="text-sm text-foreground-secondary">
              {confirmation.action === "delete"
                ? `“${saved.name}” and its provider mappings will be permanently deleted. Its ${saved.titles.length} associated titles will be unlinked. The titles and their other franchise relationships will remain. This action cannot be undone.`
                : confirmation.action === "remove"
                  ? `“${confirmation.title.title}” will be unlinked from this franchise. Its catalogue record and other relationships will remain intact.`
                  : confirmation.action === "archive"
                    ? `This franchise will be hidden from the public catalogue. Its ${saved.titles.length} associated titles and provider mappings are preserved for restoration.`
                    : `This franchise will become active again with its ${saved.titles.length} associated titles. Only published, approved titles will appear publicly.`}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => confirmDialog.current?.close()}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={
                  confirmation.action === "restore" ? "primary" : "destructive"
                }
                onClick={() => {
                  confirmDialog.current?.close();
                  save(
                    {
                      action: confirmation.action,
                      confirmed: true,
                      ...(confirmation.action === "remove" && {
                        titleId: confirmation.title.id,
                      }),
                    },
                    confirmation.action === "remove"
                      ? "Title removed."
                      : confirmation.action === "archive"
                        ? "Franchise archived."
                        : "Franchise restored.",
                  );
                }}
              >
                {confirmation.action === "delete"
                  ? "Permanently delete"
                  : "Confirm"}
              </Button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}

function AddTitlesDialog({
  franchiseId,
  disabled,
  pending,
  onAdd,
}: {
  franchiseId: string;
  disabled: boolean;
  pending: boolean;
  onAdd: (ids: string[], complete: () => void) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [results, setResults] = useState<FranchiseMemberTitle[]>();
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [searching, start] = useTransition();
  const ids = Object.keys(selection);
  return (
    <>
      <Button
        type="button"
        size="sm"
        disabled={disabled}
        onClick={() => dialog.current?.showModal()}
      >
        <Plus aria-hidden="true" className="size-4" /> Add titles
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby="add-franchise-titles"
        className="m-auto max-h-[85dvh] w-[min(34rem,calc(100%-2rem))] space-y-4 overflow-auto rounded-xl border border-border-default bg-surface-1 p-5 text-foreground backdrop:bg-black/65"
      >
        <h2 id="add-franchise-titles" className="text-lg font-semibold">
          Add titles
        </h2>
        <form
          className="flex items-center gap-2"
          action={(data) => {
            const query = data.get("query");
            if (typeof query !== "string" || query.trim().length < 2) {
              setError("Enter at least two characters.");
              return;
            }
            setError("");
            start(async () => {
              try {
                const result = await searchFranchiseTitles(franchiseId, query);
                if (result.ok) setResults(result.items);
                else setError(result.error);
              } catch {
                setError("Could not search the catalogue.");
              }
            });
          }}
        >
          <Input
            aria-label="Search catalogue titles"
            type="search"
            name="query"
            placeholder="Search games, movies and shows"
            required
            minLength={2}
            maxLength={150}
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={searching || pending}
          >
            {searching ? "Searching…" : "Search"}
          </Button>
        </form>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {results?.length === 0 && (
          <p className="text-sm text-foreground-secondary">
            No available titles match that search.
          </p>
        )}
        {results && results.length > 0 && (
          <ul className="max-h-64 divide-y divide-border-subtle overflow-auto">
            {results.map((title) => (
              <li key={title.id}>
                <label className="flex cursor-pointer items-center gap-3 p-2 hover:bg-surface-hover">
                  <input
                    type="checkbox"
                    checked={Object.hasOwn(selection, title.id)}
                    disabled={
                      pending ||
                      (ids.length >= 100 && !Object.hasOwn(selection, title.id))
                    }
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelection((old) => {
                        const next = { ...old };
                        if (checked) next[title.id] = title.title;
                        else delete next[title.id];
                        return next;
                      });
                    }}
                  />
                  <PosterThumbnail src={title.artworkUrl} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">
                      {title.title}
                    </span>
                    <span className="text-xs text-foreground-secondary">
                      {[
                        titleKind(title),
                        title.releaseYear,
                        statusLabel(title.publicationStatus),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3">
          <span role="status" className="text-sm text-foreground-secondary">
            {ids.length} selected
          </span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!ids.length || pending}
              onClick={() => {
                dialog.current?.close();
                onAdd(ids, () => {
                  setSelection({});
                  setResults(undefined);
                });
              }}
            >
              {pending ? "Adding…" : "Add selected titles"}
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
