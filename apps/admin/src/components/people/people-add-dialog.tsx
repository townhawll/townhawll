"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Plus, Search, UserPlus } from "lucide-react";
import type { PeopleDiscovery } from "@townhawll/content/people-contracts";
import { Avatar, Badge, Button, Input } from "@townhawll/ui";
import { useUnsavedChangesGuard } from "../game-content/use-game-content-leave-guard";
import { parsePersonAliases } from "./person-aliases";
import {
  createOrImportPerson,
  discoverProviderPeople,
  PeopleClientError,
} from "./people-client";

export function PeopleAddButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="primary"
        size="sm"
        onClick={() => setOpen(true)}
      >
        <Plus className="size-4" aria-hidden="true" />
        Add person
      </Button>
      {open && <PeopleAddDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function PeopleAddDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [mode, setMode] = useState<"import" | "create">("import");

  // TMDB discovery state
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [discovery, setDiscovery] = useState<PeopleDiscovery | null>(null);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importError, setImportError] = useState<string>();
  const [conflictPersonId, setConflictPersonId] = useState<string>();

  // Manual creation state
  const [name, setName] = useState("");
  const [aliasesText, setAliasesText] = useState("");
  const [biography, setBiography] = useState("");
  const [birthday, setBirthday] = useState("");
  const [deathday, setDeathday] = useState("");
  const [placeOfBirth, setPlaceOfBirth] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string>();
  const aliases = parsePersonAliases(aliasesText);
  const dirty = [
    name,
    aliasesText,
    biography,
    birthday,
    deathday,
    placeOfBirth,
  ].some((value) => value.trim());
  const discardPrompt = "Discard unsaved details for this person?";
  useUnsavedChangesGuard(dirty, discardPrompt);

  function close() {
    if (!dirty || window.confirm(discardPrompt)) onClose();
  }

  async function runSearch(term: string, page = 1) {
    const trimmed = term.trim();
    if (trimmed.length < 2) {
      setImportError("Enter at least 2 characters to search TMDB.");
      return;
    }
    setSearching(true);
    setImportError(undefined);
    setConflictPersonId(undefined);
    try {
      const result = await discoverProviderPeople(trimmed, page);
      setDiscovery(result);
      setSearchedQuery(trimmed);
    } catch (cause) {
      setImportError(
        cause instanceof PeopleClientError
          ? cause.message
          : "TMDB search failed.",
      );
    } finally {
      setSearching(false);
    }
  }

  async function handleImport(providerPersonId: string) {
    if (dirty && !window.confirm(discardPrompt)) return;
    setImportingId(providerPersonId);
    setImportError(undefined);
    setConflictPersonId(undefined);
    try {
      const created = await createOrImportPerson({
        action: "import",
        provider: "TMDB",
        providerPersonId,
      });
      onClose();
      router.push(`/content/people/${created.id}`);
      router.refresh();
    } catch (cause) {
      if (cause instanceof PeopleClientError) {
        setImportError(cause.message);
        if (cause.personId) setConflictPersonId(cause.personId);
      } else {
        setImportError("Could not import this person.");
      }
    } finally {
      setImportingId(null);
    }
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || !aliases || creating) return;
    setCreating(true);
    setCreateError(undefined);
    try {
      const created = await createOrImportPerson({
        action: "create",
        person: {
          name: trimmedName,
          ...(aliases.length > 0 && { aliases }),
          ...(biography.trim() && { biography: biography.trim() }),
          ...(birthday && { birthday }),
          ...(deathday && { deathday }),
          ...(placeOfBirth.trim() && { placeOfBirth: placeOfBirth.trim() }),
        },
      });
      onClose();
      router.push(`/content/people/${created.id}`);
      router.refresh();
    } catch (cause) {
      setCreateError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not create this person.",
      );
    } finally {
      setCreating(false);
    }
  }

  const busy = searching || Boolean(importingId) || creating;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="people-add-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-md border border-border-default bg-surface-1 shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-5 py-3.5">
          <h2 id="people-add-heading" className="text-base font-semibold">
            Add person
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={close}
          >
            Close
          </Button>
        </div>

        <div className="flex gap-1 border-b border-border-subtle px-5 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setMode("import")}
            className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
              mode === "import"
                ? "border-accent text-foreground-primary"
                : "border-transparent text-foreground-secondary hover:text-foreground-primary"
            }`}
          >
            Import from TMDB
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setMode("create")}
            className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
              mode === "create"
                ? "border-accent text-foreground-primary"
                : "border-transparent text-foreground-secondary hover:text-foreground-primary"
            }`}
          >
            Create manually
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {mode === "import" ? (
            <div className="space-y-4">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void runSearch(query);
                }}
                className="flex gap-2"
              >
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search TMDB by person name…"
                  minLength={2}
                  maxLength={120}
                  disabled={busy}
                  autoFocus
                />
                <Button
                  type="submit"
                  variant="secondary"
                  size="sm"
                  disabled={busy || query.trim().length < 2}
                >
                  <Search className="size-4" aria-hidden="true" />
                  {searching ? "Searching…" : "Search"}
                </Button>
              </form>

              {importError && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-default bg-surface-2 px-3 py-2 text-xs text-foreground-primary"
                >
                  <span>{importError}</span>
                  {conflictPersonId && (
                    <Link
                      href={`/content/people/${conflictPersonId}`}
                      onClick={onClose}
                      className="font-medium text-accent hover:underline"
                    >
                      Open existing person
                    </Link>
                  )}
                </div>
              )}

              {discovery && discovery.items.length === 0 && (
                <p className="py-6 text-center text-sm text-foreground-secondary">
                  No TMDB people matched &ldquo;{searchedQuery}&rdquo;.
                </p>
              )}

              {discovery && discovery.items.length > 0 && (
                <div className="space-y-3">
                  <ul className="divide-y divide-border-subtle rounded-md border border-border-subtle">
                    {discovery.items.map((item) => (
                      <li
                        key={item.providerPersonId}
                        className="flex items-center justify-between gap-3 px-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar
                            alt=""
                            fallback={item.name}
                            src={item.portraitUrl}
                            className="size-10 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {item.name}
                            </p>
                            <p className="text-xs text-foreground-secondary">
                              TMDB #{item.providerPersonId}
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.personId ? (
                            <>
                              <Badge variant="neutral">Already imported</Badge>
                              <Link
                                href={`/content/people/${item.personId}`}
                                onClick={onClose}
                                className="rounded-sm border border-border-default px-2.5 py-1 text-xs font-medium hover:bg-surface-2"
                              >
                                Open
                              </Link>
                            </>
                          ) : (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                void handleImport(item.providerPersonId)
                              }
                            >
                              {importingId === item.providerPersonId
                                ? "Importing…"
                                : "Import"}
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>

                  {(discovery.page > 1 || discovery.nextPage) && (
                    <div className="flex items-center justify-between text-xs text-foreground-secondary">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy || discovery.page <= 1}
                        onClick={() =>
                          void runSearch(searchedQuery, discovery.page - 1)
                        }
                      >
                        Previous
                      </Button>
                      <span>Page {discovery.page}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy || !discovery.nextPage}
                        onClick={() =>
                          discovery.nextPage &&
                          void runSearch(searchedQuery, discovery.nextPage)
                        }
                      >
                        Next
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <form
              onSubmit={(event) => void handleCreate(event)}
              className="space-y-3"
            >
              <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
                Name *
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  maxLength={300}
                  disabled={busy}
                  placeholder="Full canonical name"
                  autoFocus
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
                Aliases (comma-separated)
                <Input
                  value={aliasesText}
                  onChange={(event) => setAliasesText(event.target.value)}
                  disabled={busy}
                  placeholder={'Alternate name, "Last, First"'}
                  aria-invalid={!aliases}
                />
                {!aliases && (
                  <span role="alert">
                    Close the quotation marks around the alias.
                  </span>
                )}
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
                  Birth date
                  <Input
                    type="date"
                    value={birthday}
                    onChange={(event) => setBirthday(event.target.value)}
                    disabled={busy}
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
                  Death date
                  <Input
                    type="date"
                    value={deathday}
                    onChange={(event) => setDeathday(event.target.value)}
                    disabled={busy}
                  />
                </label>
              </div>
              <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
                Place of birth
                <Input
                  value={placeOfBirth}
                  onChange={(event) => setPlaceOfBirth(event.target.value)}
                  maxLength={300}
                  disabled={busy}
                  placeholder="City, Country"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
                Biography
                <textarea
                  value={biography}
                  onChange={(event) => setBiography(event.target.value)}
                  rows={4}
                  maxLength={20000}
                  disabled={busy}
                  className="w-full rounded-sm border border-border-default bg-surface-1 px-3 py-2 text-sm text-foreground-primary placeholder:text-foreground-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  placeholder="Short biography…"
                />
              </label>
              {createError && (
                <p role="alert" className="text-xs text-destructive">
                  {createError}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={close}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={busy || !name.trim() || !aliases}
                >
                  <UserPlus className="size-4" aria-hidden="true" />
                  {creating ? "Creating…" : "Create person"}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
