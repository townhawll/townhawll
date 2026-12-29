"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState, type FormEvent } from "react";
import { ArrowLeft, Save } from "lucide-react";
import type {
  PersonDetails,
  PersonPortrait,
} from "@townhawll/content/people-contracts";
import { Badge, Button, Input } from "@townhawll/ui";
import { useUnsavedChangesGuard } from "../game-content/use-game-content-leave-guard";
import { formatPersonAliases, parsePersonAliases } from "./person-aliases";
import {
  fetchPersonDetails,
  mutatePerson,
  PeopleClientError,
} from "./people-client";
import {
  permanentDeleteBlockReason,
  PersonLifecycleDialog,
  type PersonLifecycleAction,
} from "./person-lifecycle-dialog";
import { PersonPortraitManager } from "./person-portrait-manager";

const creditTypeLabels: Record<string, string> = {
  CAST: "Cast",
  CREW: "Crew",
  CREATOR: "Creator",
};

export function PersonEditor({
  initial,
  canEdit,
  canDelete,
}: {
  initial: PersonDetails;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [person, setPerson] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [aliasesText, setAliasesText] = useState(
    formatPersonAliases(initial.aliases),
  );
  const [biography, setBiography] = useState(initial.biography ?? "");
  const [birthday, setBirthday] = useState(initial.birthday ?? "");
  const [deathday, setDeathday] = useState(initial.deathday ?? "");
  const [placeOfBirth, setPlaceOfBirth] = useState(initial.placeOfBirth ?? "");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [loading, setLoading] = useState<"person" | "credits" | null>(null);
  const creditsLoading = loading !== null;
  const [lifecycleAction, setLifecycleAction] =
    useState<PersonLifecycleAction | null>(null);

  const aliases = parsePersonAliases(aliasesText);
  const changes = {
    ...(name.trim() !== person.name.trim() && { name: name.trim() }),
    ...(aliases &&
      JSON.stringify(aliases) !== JSON.stringify(person.aliases) && {
        aliases,
      }),
    ...((biography.trim() || null) !== (person.biography?.trim() || null) && {
      biography: biography.trim() || null,
    }),
    ...((birthday || null) !== person.birthday && {
      birthday: birthday || null,
    }),
    ...((deathday || null) !== person.deathday && {
      deathday: deathday || null,
    }),
    ...((placeOfBirth.trim() || null) !==
      (person.placeOfBirth?.trim() || null) && {
      placeOfBirth: placeOfBirth.trim() || null,
    }),
  };
  const dirty = !aliases || Object.keys(changes).length > 0;
  useUnsavedChangesGuard(dirty, "Discard unsaved changes to this person?");

  const editable =
    canEdit && !person.archivedAt && !conflict && loading !== "person";
  const deleteReason = permanentDeleteBlockReason(person);
  const totalCreditPages = Math.max(
    1,
    Math.ceil(person.credits.total / person.credits.pageSize),
  );

  async function reloadPerson(page = person.credits.page) {
    setLoading("person");
    setError(undefined);
    try {
      const next = await fetchPersonDetails(
        person.id,
        page,
        person.credits.pageSize,
      );
      setPerson(next);
      setName(next.name);
      setAliasesText(formatPersonAliases(next.aliases));
      setBiography(next.biography ?? "");
      setBirthday(next.birthday ?? "");
      setDeathday(next.deathday ?? "");
      setPlaceOfBirth(next.placeOfBirth ?? "");
      setConflict(false);
    } catch (cause) {
      setConflict(true);
      setError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not reload person details.",
      );
    } finally {
      setLoading(null);
    }
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (
      !editable ||
      !dirty ||
      !name.trim() ||
      !aliases ||
      saving ||
      creditsLoading
    )
      return;
    setSaving(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const saved = await mutatePerson(person.id, {
        action: "update",
        revision: person.revision,
        changes,
      });
      setPerson((current) => ({ ...current, revision: saved.revision }));
      await reloadPerson(person.credits.page);
      setMessage("Person changes saved.");
      router.refresh();
    } catch (cause) {
      if (cause instanceof PeopleClientError && cause.code === "CONFLICT") {
        setConflict(true);
      }
      setError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not save person changes.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function loadCreditsPage(page: number) {
    setLoading("credits");
    setError(undefined);
    try {
      const next = await fetchPersonDetails(
        person.id,
        page,
        person.credits.pageSize,
      );
      setPerson((current) => ({ ...current, credits: next.credits }));
    } catch (cause) {
      setError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not load associated credits.",
      );
    } finally {
      setLoading(null);
    }
  }

  const handlePortraitChange = useCallback((portrait: PersonPortrait) => {
    setPerson((current) => ({ ...current, portrait }));
  }, []);

  function openLifecycle(action: PersonLifecycleAction) {
    if (
      dirty &&
      !window.confirm("Continue without saving changes to this person?")
    )
      return;
    setLifecycleAction(action);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <Link
            href="/content/people"
            className="inline-flex items-center gap-1.5 text-xs text-foreground-secondary hover:text-foreground-primary"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Back to People
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {person.name}
            </h1>
            <Badge variant={person.archivedAt ? "neutral" : "success"}>
              {person.archivedAt ? "Archived" : "Active"}
            </Badge>
            {person.mappings.map((mapping) => (
              <Badge
                key={`${mapping.provider}:${mapping.providerPersonId}`}
                variant="neutral"
              >
                {mapping.provider} #{mapping.providerPersonId}
              </Badge>
            ))}
          </div>
          <p className="text-xs text-foreground-secondary">
            {person.creditCount.toLocaleString("en")}{" "}
            {person.creditCount === 1 ? "credit" : "credits"}
          </p>
        </div>

        {canDelete && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={saving || conflict || creditsLoading}
              onClick={() =>
                openLifecycle(person.archivedAt ? "restore" : "archive")
              }
            >
              {person.archivedAt ? "Restore person" : "Archive person"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={
                !person.canDeletePermanently ||
                saving ||
                conflict ||
                creditsLoading
              }
              title={deleteReason ?? undefined}
              onClick={() => openLifecycle("delete")}
            >
              Delete permanently
            </Button>
          </div>
        )}
      </div>

      {canDelete && deleteReason && (
        <p className="text-xs text-foreground-secondary">
          Permanent deletion unavailable: {deleteReason}
        </p>
      )}

      {person.archivedAt && (
        <div className="rounded-md border border-border-default bg-surface-1 px-4 py-3 text-xs text-foreground-secondary">
          This person is archived. Restore them before editing metadata or
          portraits.
        </div>
      )}

      {message && (
        <p
          role="status"
          className="rounded-md border border-border-default bg-surface-1 px-4 py-2.5 text-sm text-foreground-primary"
        >
          {message}
        </p>
      )}

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-default bg-surface-1 px-4 py-2.5 text-sm">
          <p role="alert" className="text-destructive">
            {error}
          </p>
          {conflict && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={creditsLoading}
              onClick={() => {
                if (
                  !dirty ||
                  window.confirm("Reload and discard your unsaved changes?")
                ) {
                  void reloadPerson();
                }
              }}
            >
              Reload latest
            </Button>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
        <div className="space-y-6">
          <form
            onSubmit={(event) => void handleSave(event)}
            className="space-y-4 rounded-lg border border-border-default bg-surface-1 p-5"
          >
            <h2 className="text-sm font-semibold">Metadata</h2>
            <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
              Name *
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                maxLength={300}
                disabled={!editable || saving}
              />
            </label>
            <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
              Aliases (comma-separated)
              <Input
                value={aliasesText}
                onChange={(event) => setAliasesText(event.target.value)}
                disabled={!editable || saving}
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
                  disabled={!editable || saving}
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
                Death date
                <Input
                  type="date"
                  value={deathday}
                  onChange={(event) => setDeathday(event.target.value)}
                  disabled={!editable || saving}
                />
              </label>
            </div>
            <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
              Place of birth
              <Input
                value={placeOfBirth}
                onChange={(event) => setPlaceOfBirth(event.target.value)}
                maxLength={300}
                disabled={!editable || saving}
              />
            </label>
            <label className="grid gap-1 text-xs font-medium text-foreground-secondary">
              Biography
              <textarea
                value={biography}
                onChange={(event) => setBiography(event.target.value)}
                rows={5}
                maxLength={20000}
                disabled={!editable || saving}
                className="w-full rounded-sm border border-border-default bg-surface-1 px-3 py-2 text-sm text-foreground-primary placeholder:text-foreground-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
              />
            </label>
            {editable && (
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {dirty && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={() => {
                      if (!window.confirm("Discard all unsaved changes?"))
                        return;
                      setName(person.name);
                      setAliasesText(formatPersonAliases(person.aliases));
                      setBiography(person.biography ?? "");
                      setBirthday(person.birthday ?? "");
                      setDeathday(person.deathday ?? "");
                      setPlaceOfBirth(person.placeOfBirth ?? "");
                    }}
                  >
                    Discard changes
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={
                    !dirty ||
                    !name.trim() ||
                    !aliases ||
                    saving ||
                    creditsLoading
                  }
                >
                  <Save className="size-4" aria-hidden="true" />
                  {saving ? "Saving…" : "Save changes"}
                </Button>
              </div>
            )}
          </form>

          <section className="space-y-3 rounded-lg border border-border-default bg-surface-1 p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">
                Associated titles &amp; credits ({person.credits.total})
              </h2>
              {creditsLoading && (
                <span
                  className="text-xs text-foreground-secondary"
                  role="status"
                >
                  Loading…
                </span>
              )}
            </div>
            {person.credits.items.length === 0 ? (
              <p className="text-xs text-foreground-secondary">
                {person.credits.total
                  ? "No credits on this page."
                  : "No catalogue title credits are linked to this person yet."}
              </p>
            ) : (
              <ul className="divide-y divide-border-subtle rounded-md border border-border-subtle">
                {person.credits.items.map((credit) => (
                  <li
                    key={credit.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      {credit.title.deletedAt ? (
                        <span className="font-medium text-foreground-primary">
                          {credit.title.title}
                        </span>
                      ) : (
                        <Link
                          href={`/content/catalogue/${credit.title.id}`}
                          className="font-medium text-foreground-primary hover:underline"
                        >
                          {credit.title.title}
                        </Link>
                      )}
                      <p className="text-foreground-secondary">
                        {[
                          creditTypeLabels[credit.type] ?? credit.type,
                          credit.characterName || credit.job,
                          credit.department,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="neutral">{credit.title.type}</Badge>
                      <Badge
                        variant={
                          credit.title.deletedAt
                            ? "danger"
                            : credit.title.publicationStatus === "PUBLISHED"
                              ? "success"
                              : "neutral"
                        }
                      >
                        {credit.title.deletedAt
                          ? "Deleted"
                          : credit.title.publicationStatus === "PUBLISHED"
                            ? "Published"
                            : credit.title.publicationStatus === "ARCHIVED"
                              ? "Archived"
                              : credit.title.publicationStatus === "HIDDEN"
                                ? "Hidden"
                                : "Draft"}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {(totalCreditPages > 1 || person.credits.page > 1) && (
              <div className="flex items-center justify-between text-xs text-foreground-secondary">
                <span>
                  Page {person.credits.page} of {totalCreditPages}
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={creditsLoading || person.credits.page <= 1}
                    onClick={() =>
                      void loadCreditsPage(person.credits.page - 1)
                    }
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={
                      creditsLoading || person.credits.page >= totalCreditPages
                    }
                    onClick={() =>
                      void loadCreditsPage(person.credits.page + 1)
                    }
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </section>
        </div>

        <PersonPortraitManager
          personId={person.id}
          portrait={person.portrait}
          canEdit={canEdit}
          archived={Boolean(person.archivedAt)}
          onPortraitChange={handlePortraitChange}
        />
      </div>

      {lifecycleAction && (
        <PersonLifecycleDialog
          personId={person.id}
          personName={person.name}
          revision={person.revision}
          action={lifecycleAction}
          onClose={() => setLifecycleAction(null)}
          onReload={() => {
            setLifecycleAction(null);
            void reloadPerson();
          }}
          onCompleted={(action, revision) => {
            setLifecycleAction(null);
            if (action === "delete") {
              router.replace("/content/people");
              router.refresh();
              return;
            }
            if (revision)
              setPerson((current) => ({
                ...current,
                revision,
                archivedAt: action === "archive" ? revision : null,
              }));
            setMessage(
              action === "archive" ? "Person archived." : "Person restored.",
            );
            void reloadPerson(person.credits.page);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
