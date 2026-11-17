"use client";
import { taxonomyFormError } from "./taxonomy-form";
import { useRef, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { Checkbox } from "@townhawll/ui";
import {
  KEYWORD_GROUPS,
  taxonomySnapshotSchema,
  type TaxonomySnapshot,
} from "@townhawll/content/taxonomy";
import {
  taxonomyMutationSchema,
  taxonomySlug,
  type TaxonomyKind,
} from "@townhawll/content/taxonomy-contracts";
import type { createTaxonomyService } from "@townhawll/content/taxonomy-server";
import {
  TextField,
  SelectField,
  EditorButton as Button,
} from "../editorial/fields";
type Service = ReturnType<typeof createTaxonomyService>;
type Page = Awaited<ReturnType<Service["list"]>>;
type Item = Page["items"][number];
type Detail = Awaited<ReturnType<Service["detail"]>>;
type Preview = Awaited<ReturnType<Service["previewMerge"]>>;
async function request<T>(query: string, body?: unknown): Promise<T> {
  const response = await fetch("/api/content/taxonomy" + query, {
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || !("ok" in result))
    throw new Error("The request could not be completed.");
  if (!response.ok || !result.ok)
    throw new Error(
      "error" in result && typeof result.error === "string"
        ? result.error
        : "Try again.",
    );
  if (!("data" in result)) throw new Error("Incomplete response.");
  return result.data as T;
}
export function TaxonomyManager({
  initial,
  initialVocabulary,
  capabilities,
}: Readonly<{
  initial: Page;
  initialVocabulary: TaxonomySnapshot;
  capabilities: {
    create: boolean;
    update: boolean;
    retire: boolean;
    merge: boolean;
    audit: boolean;
  };
}>) {
  const [page, setPage] = useState(initial),
    [vocabulary, setVocabulary] = useState(initialVocabulary),
    [kind, setKind] = useState<TaxonomyKind>("genres"),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState("ACTIVE"),
    [media, setMedia] = useState("ALL"),
    [group, setGroup] = useState("ALL");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [notice, setNotice] = useState<string | null>(null),
    [editing, setEditing] = useState<Item | null>(null),
    [action, setAction] = useState<
      "create" | "update" | "retire" | "restore" | "merge"
    >("create"),
    [detail, setDetail] = useState<Detail | null>(null),
    [preview, setPreview] = useState<Preview | null>(null);
  const [name, setName] = useState(""),
    [slug, setSlug] = useState(""),
    [definition, setDefinition] = useState(""),
    [aliases, setAliases] = useState(""),
    [types, setTypes] = useState<("MOVIE" | "SERIES" | "GAME")[]>([]),
    [editGroup, setEditGroup] = useState<string>("THEME"),
    [reason, setReason] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [destination, setDestination] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const detailRequest = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null),
    latest = useRef(0);
  async function load(nextPage = 1, nextKind = kind) {
    const token = ++latest.current;
    setBusy(true);
    setError(null);
    try {
      const filters = new URLSearchParams({
        kind: nextKind,
        query,
        status,
        mediaType: media,
        group: nextKind === kind ? group : "ALL",
        page: String(nextPage),
      });
      const [result, terms] = await Promise.all([
        request<Page>("?" + filters.toString()),
        request<unknown>("?view=vocabulary"),
      ]);
      if (token !== latest.current) return;
      setPage(result);
      setVocabulary(taxonomySnapshotSchema.parse(terms));
    } catch (e) {
      if (token === latest.current)
        setError(
          e instanceof Error ? e.message : "Taxonomy could not be loaded.",
        );
    } finally {
      if (token === latest.current) setBusy(false);
    }
  }
  async function open(next: typeof action, item: Item | null = null) {
    setAction(next);
    setEditing(item);
    setName(item?.name ?? "");
    setSlug(item?.slug ?? "");
    setDefinition(item?.definition ?? "");
    setAliases(item?.aliases.join("\n") ?? "");
    setTypes(item ? [...item.mediaTypes] : []);
    setEditGroup(item?.group ?? "THEME");
    setReason("");
    setConfirmed(false);
    setDestination("");
    setPreview(null);
    setDetail(null);
    setError(null);
    dialog.current?.showModal();
    setDialogOpen(true);
    const detailToken = ++detailRequest.current;
    if (item)
      try {
        const result = await request<Detail>(
          `?view=detail&kind=${kind}&id=${encodeURIComponent(item.databaseId)}`,
        );
        if (detailToken === detailRequest.current) setDetail(result);
      } catch (e) {
        if (detailToken === detailRequest.current)
          setError(
            e instanceof Error ? e.message : "Usage could not be checked.",
          );
      }
  }
  const destinations = vocabulary.terms.filter(
    (t) =>
      t.id.startsWith(kind + ":") &&
      t.status === "ACTIVE" &&
      t.databaseId !== editing?.databaseId,
  );
  async function save() {
    setError(null);
    const fields = {
      name,
      definition: definition.trim() || null,
      aliases: aliases
        .split("\n")
        .map((v) => v.trim())
        .filter(Boolean),
      mediaTypes: types,
      group: kind === "keywords" ? editGroup : null,
    };
    const payload =
      action === "create"
        ? { action, kind, slug, fields, reason }
        : action === "update"
          ? {
              action,
              kind,
              id: editing!.databaseId,
              revision: editing!.revision,
              fields,
              reason,
              confirmImpact: confirmed,
            }
          : action === "merge"
            ? {
                action,
                kind,
                id: editing!.databaseId,
                revision: preview?.sourceRevision,
                destinationId: destination,
                destinationRevision: preview?.destinationRevision,
                impactVersion: preview?.impactVersion,
                reason,
                confirmed,
              }
            : {
                action,
                kind,
                id: editing!.databaseId,
                revision: editing!.revision,
                reason,
                confirmed,
              };
    const parsed = taxonomyMutationSchema.safeParse(payload);
    if (!parsed.success) {
      setError(
        taxonomyFormError(parsed.error.issues.map((issue) => issue.path)),
      );
      return;
    }
    if (action === "merge" && !preview) {
      setError("Preview the merge before confirming.");
      return;
    }
    setBusy(true);
    try {
      const result = await request<{
        operationId?: string;
        unchanged?: boolean;
      }>("", parsed.data);
      dialog.current?.close();
      setNotice(
        result.unchanged
          ? "No changes to save."
          : result.operationId
            ? `Merge completed. Operation ${result.operationId}`
            : "Taxonomy updated.",
      );
      await load(page.page);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "The change could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function previewMerge() {
    setBusy(true);
    try {
      setPreview(
        await request<Preview>(
          `?view=merge&kind=${kind}&id=${encodeURIComponent(editing!.databaseId)}&destinationId=${encodeURIComponent(destination)}`,
        ),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Merge preview failed.");
    } finally {
      setBusy(false);
    }
  }
  function can(item: Item, a: "update" | "retire" | "merge") {
    return capabilities[a] && (a !== "merge" || !item.mergedIntoId);
  }
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <header className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:gap-4">
        <div>
          <p className="mb-1 text-xs text-foreground-muted">Catalogue</p>
          <h1 className="text-xl font-semibold">Taxonomy Management</h1>
          <p className="mt-1 text-[13px] text-foreground-muted">
            Manage the vocabulary editors use across the catalogue.
          </p>
        </div>
        {capabilities.create && (
          <Button
            onClick={() => {
              void open("create");
            }}
          >
            <Plus className="size-3.5" />
            Add {kind === "genres" ? "genre" : "keyword"}
          </Button>
        )}
      </header>
      <div className="flex gap-1 border-b border-border-subtle pb-2">
        {(["genres", "keywords"] as const).map((value) => (
          <Button
            key={value}
            variant={kind === value ? "secondary" : "ghost"}
            aria-pressed={kind === value}
            onClick={() => {
              if (value === kind) return;
              setKind(value);
              setGroup("ALL");
              void load(1, value);
            }}
          >
            {value === "genres" ? "Genres" : "Discovery keywords"}
          </Button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
        className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(12rem,1fr)_8rem_9rem_11rem_auto]"
      >
        <TextField
          label="Search taxonomy"
          value={query}
          onChange={setQuery}
          placeholder="Name, alias or definition"
          maxLength={100}
        />
        <SelectField
          label="Status"
          value={status}
          options={["ACTIVE", "RETIRED", "UNREVIEWED", "ALL"]}
          onChange={setStatus}
        />
        <SelectField
          label="Content type"
          value={media}
          options={["ALL", "MOVIE", "SERIES", "GAME"]}
          onChange={setMedia}
        />
        {kind === "keywords" ? (
          <SelectField
            label="Group"
            value={group}
            options={["ALL", ...KEYWORD_GROUPS.map((g) => g.id)]}
            optionLabel={(v) =>
              KEYWORD_GROUPS.find((g) => g.id === v)?.name ?? "All groups"
            }
            onChange={setGroup}
          />
        ) : (
          <div className="hidden lg:block" />
        )}
        <Button type="submit" variant="secondary" disabled={busy}>
          <Search className="size-3.5" />
          Search
        </Button>
      </form>
      {error && !dialogOpen && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-foreground-secondary">
          {notice}
        </p>
      )}
      <div
        className="overflow-x-auto rounded-md border border-border-default"
        aria-busy={busy}
      >
        <table className="w-full text-left text-[13px]">
          <thead className="border-b border-border-default bg-surface-1 text-xs text-foreground-muted">
            <tr>
              {["Taxonomy", "Status", "Content types", "Usage", "Actions"].map(
                (v) => (
                  <th key={v} className="px-3 py-2.5 font-medium">
                    {v}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {page.items.map((item) => (
              <tr
                key={item.databaseId}
                className="border-b border-border-subtle last:border-0"
              >
                <td className="px-3 py-3">
                  <details>
                    <summary className="cursor-pointer font-medium">
                      {item.name}
                    </summary>
                    <div className="mt-2 max-w-md space-y-2 text-xs leading-5 text-foreground-secondary">
                      <p>{item.definition ?? "No definition supplied."}</p>
                      <p>Aliases: {item.aliases.join(", ") || "None"}</p>
                      <p>Revision {item.revision}</p>
                    </div>
                  </details>
                  <p className="mt-1 text-[11px] text-foreground-muted">
                    {item.id}
                  </p>
                  {item.group && (
                    <p className="mt-1 text-[11px] text-foreground-muted">
                      {KEYWORD_GROUPS.find((g) => g.id === item.group)?.name}
                    </p>
                  )}
                </td>
                <td className="px-3 py-3 text-xs">
                  {item.status.toLowerCase()}
                </td>
                <td className="px-3 py-3 text-xs text-foreground-secondary">
                  {item.mediaTypes.map((t) => t.toLowerCase()).join(", ") ||
                    "Unassigned"}
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-xs text-foreground-secondary">
                  {item.usage.titles} titles
                  <br />
                  {item.usage.drafts} drafts
                </td>
                <td className="px-3 py-3">
                  <div className="flex gap-1">
                    {can(item, "update") && (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          void open("update", item);
                        }}
                      >
                        Edit
                      </Button>
                    )}
                    {can(item, "retire") && !item.mergedIntoId && (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          void open(
                            item.status === "RETIRED" ? "restore" : "retire",
                            item,
                          );
                        }}
                      >
                        {item.status === "RETIRED" ? "Restore" : "Retire"}
                      </Button>
                    )}
                    {can(item, "merge") && (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          void open("merge", item);
                        }}
                      >
                        Merge
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {!page.items.length && (
              <tr>
                <td
                  colSpan={5}
                  className="px-3 py-8 text-center text-foreground-muted"
                >
                  No taxonomy matches these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-foreground-muted">
        <p>
          {page.total} results · Page {page.page}
        </p>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            disabled={busy || page.page <= 1}
            onClick={() => {
              void load(page.page - 1);
            }}
          >
            Previous
          </Button>
          <Button
            variant="ghost"
            disabled={busy || page.page * 20 >= page.total}
            onClick={() => {
              void load(page.page + 1);
            }}
          >
            Next
          </Button>
        </div>
      </div>
      <dialog
        ref={dialog}
        onClose={() => {
          setDialogOpen(false);
          setError(null);
          detailRequest.current++;
        }}
        className="m-auto max-h-[90dvh] w-[min(40rem,94vw)] overflow-y-auto rounded-lg border border-border-default bg-surface-1 p-5 text-foreground shadow-overlay backdrop:bg-black/70"
        aria-labelledby="taxonomy-dialog-heading"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="taxonomy-dialog-heading" className="text-sm font-semibold">
            {action === "create"
              ? "Add taxonomy"
              : action === "update"
                ? "Edit taxonomy"
                : action === "merge"
                  ? "Merge equivalent terms"
                  : action === "retire"
                    ? "Retire taxonomy"
                    : "Restore taxonomy"}
          </h2>
          <Button
            variant="ghost"
            disabled={busy}
            aria-label="Close taxonomy dialog"
            onClick={() => dialog.current?.close()}
          >
            <X className="size-4" />
          </Button>
        </div>
        {editing && (
          <p className="mb-4 text-xs text-foreground-muted">
            {editing.id} · revision {editing.revision}. Identity and slug stay
            unchanged.
          </p>
        )}
        {detail && (
          <p className="mb-4 rounded border border-border-subtle p-2.5 text-xs text-foreground-secondary">
            Used by {detail.usage.titles} canonical titles and{" "}
            {detail.usage.drafts} active drafts.
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="space-y-4"
        >
          {(action === "create" || action === "update") && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField
                  label="Display name"
                  value={name}
                  maxLength={100}
                  onChange={(v) => {
                    setName(v);
                    if (action === "create") setSlug(taxonomySlug(v));
                  }}
                />
                {action === "create" ? (
                  <TextField
                    label="Stable slug"
                    value={slug}
                    onChange={setSlug}
                    maxLength={140}
                  />
                ) : (
                  <div className="self-center text-xs text-foreground-muted">
                    Slug: {slug}
                  </div>
                )}
              </div>
              <TextField
                label="Definition"
                value={definition}
                onChange={setDefinition}
                multiline
                maxLength={4000}
              />
              <fieldset>
                <legend className="mb-2 text-xs font-medium">
                  Applicable content types
                </legend>
                <div className="flex gap-4">
                  {(["MOVIE", "SERIES", "GAME"] as const).map((type) => (
                    <label
                      key={type}
                      className="flex items-center gap-2 text-xs"
                    >
                      <Checkbox
                        checked={types.includes(type)}
                        onCheckedChange={() =>
                          setTypes((old) =>
                            old.includes(type)
                              ? old.filter((v) => v !== type)
                              : [...old, type],
                          )
                        }
                      />
                      {type.toLowerCase()}
                    </label>
                  ))}
                </div>
              </fieldset>
              {kind === "keywords" && (
                <SelectField
                  label="Keyword group"
                  value={editGroup}
                  options={KEYWORD_GROUPS.map((g) => g.id)}
                  optionLabel={(v) =>
                    KEYWORD_GROUPS.find((g) => g.id === v)?.name ?? v
                  }
                  onChange={setEditGroup}
                />
              )}
              <TextField
                label="Aliases"
                help="One per line. Names and aliases must be unambiguous within this taxonomy kind."
                value={aliases}
                onChange={setAliases}
                multiline
                maxLength={2100}
              />
              {editing && (
                <p className="text-xs leading-5 text-foreground-muted">
                  Definition changes invalidate generation snapshots.
                  Applicability cannot exclude content types already using this
                  term.
                </p>
              )}
            </>
          )}
          {action === "retire" && (
            <p className="text-[13px] leading-6">
              Existing title relationships and saved draft references stay
              intact. Editors cannot make new selections or submit retired
              terms.
            </p>
          )}
          {action === "restore" && (
            <p className="text-[13px] leading-6">
              Restoration checks current name, alias and applicability rules
              before allowing new selections.
            </p>
          )}
          {action === "merge" && (
            <>
              <p className="text-xs leading-5 text-foreground-muted">
                Use only for genuinely equivalent terms. The source is retired;
                its historical identity is preserved. Open editors will receive
                a revision conflict.
              </p>
              <SelectField
                label="Merge into"
                value={destination}
                options={["", ...destinations.map((t) => t.databaseId)]}
                optionLabel={(id) =>
                  destinations.find((t) => t.databaseId === id)?.name ??
                  "Select destination"
                }
                onChange={(id) => {
                  setDestination(id);
                  setPreview(null);
                  setConfirmed(false);
                }}
              />
              <Button
                variant="secondary"
                disabled={!destination || busy}
                onClick={() => {
                  void previewMerge();
                }}
              >
                Preview merge
              </Button>
              {preview && (
                <p className="rounded border border-border-subtle p-3 text-xs leading-6">
                  {preview.sourceName} → {preview.destinationName}.{" "}
                  {preview.titleAssociations} title associations will move;{" "}
                  {preview.duplicateAssociations} existing destination
                  associations will be deduplicated. {preview.drafts} active
                  drafts will be reconciled. No unrelated draft fields are
                  changed.
                  {!!preview.omittedAliases.length && (
                    <span className="block">
                      Ambiguous aliases that will not transfer:{" "}
                      {preview.omittedAliases.join(", ")}
                    </span>
                  )}
                </p>
              )}
            </>
          )}
          <TextField
            label="Reason for change"
            value={reason}
            onChange={setReason}
            maxLength={500}
            help="At least 10 characters. Included in the audit record."
          />
          {action !== "create" && (
            <label className="flex items-start gap-2 text-xs leading-5">
              <Checkbox
                checked={confirmed}
                onCheckedChange={(v) => setConfirmed(v === true)}
              />
              I reviewed the affected titles/drafts and confirm this{" "}
              {action === "merge" ? "equivalence and merge" : "change"}.
            </label>
          )}
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-border-subtle pt-3">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                busy ||
                (action !== "create" && !detail) ||
                (action === "merge" && !preview)
              }
            >
              {busy
                ? "Saving…"
                : action === "create"
                  ? "Create"
                  : action === "update"
                    ? "Save changes"
                    : action === "merge"
                      ? "Confirm merge"
                      : action === "retire"
                        ? "Retire"
                        : "Restore"}
            </Button>
          </div>
        </form>
        {capabilities.audit && detail && (
          <details className="mt-4 border-t border-border-subtle pt-3">
            <summary className="cursor-pointer text-xs text-foreground-muted">
              Recent changes
            </summary>
            <ul className="mt-2 space-y-3">
              {detail.history.map((event, index) => (
                <li key={index} className="text-xs leading-5">
                  <p>
                    {event.action} ·{" "}
                    {new Date(event.createdAt).toLocaleString()}
                  </p>
                  <p className="text-foreground-muted">
                    Actor: {event.actorId} · {event.reason}
                  </p>
                  <pre className="mt-1 max-w-full overflow-x-auto whitespace-pre-wrap text-[11px] text-foreground-secondary">
                    {JSON.stringify(event.changes, null, 2)}
                  </pre>
                </li>
              ))}
              {!detail.history.length && (
                <li className="text-xs text-foreground-muted">
                  No recorded changes yet.
                </li>
              )}
            </ul>
          </details>
        )}
      </dialog>
    </div>
  );
}
