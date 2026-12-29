"use client";

import { ArrowLeft, Check, ExternalLink, RefreshCw, Save } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Badge, Button } from "@townhawll/ui";
import type { CatalogueEditor as Title } from "@townhawll/content/catalogue-editor";
import type { TaxonomyTerm } from "@townhawll/content/taxonomy";
import type { GameChildReference } from "@townhawll/content/game-child-contracts";
import { GameChildManager } from "../game-content/game-child-manager";
import { useGameContentLeaveGuard } from "../game-content/use-game-content-leave-guard";
import { gameContentTab } from "../game-content/game-content-client";
import { MediaProcessingStatus } from "../editorial/media-processing-status";
import { TaxonomySelector } from "../editorial/taxonomy-selector";
import { PreviewImage } from "../content-import/preview-image";
import {
  CatalogueFields,
  CatalogueRows,
  readable,
  type EditableRow,
  type Values,
} from "./catalogue-fields";
import {
  sections,
  sectionValue,
  tabDescriptions,
  tabs,
  type Section,
  type Tab,
} from "./catalogue-sections";

const blockerLabels: Record<Title["blockers"][number], string> = {
  REVIEW_REQUIRED: "The editorial review must be approved.",
  TITLE_REQUIRED: "Enter a title.",
  OVERVIEW_REQUIRED: "Add an overview.",
  RELEASE_REQUIRED: "Enter the original release date or year.",
  INVALID_SERIES_DATES: "Set a last air date that follows the first air date.",
  POSTER_REQUIRED:
    "Choose a title poster in Media and wait for processing to finish.",
  METADATA_REQUIRED: "Save the metadata for this title type.",
  CLASSIFICATION_INVALID:
    "Resolve the incompatible genres or discovery keywords.",
};
const reviewLabels: Record<Title["reviewStatus"], string> = {
  NEEDS_REVIEW: "Needs review",
  APPROVED: "Review approved",
  REJECTED: "Review rejected",
};
const publicationLabels: Record<Title["publicationStatus"], string> = {
  DRAFT: "Unpublished",
  PUBLISHED: "Published",
  HIDDEN: "Hidden",
  ARCHIVED: "Archived",
};
const blockerTabs: Partial<Record<Title["blockers"][number], Tab>> = {
  TITLE_REQUIRED: "Overview",
  OVERVIEW_REQUIRED: "Overview",
  RELEASE_REQUIRED: "Overview",
  POSTER_REQUIRED: "Media",
  METADATA_REQUIRED: "Releases",
  INVALID_SERIES_DATES: "Releases",
  CLASSIFICATION_INVALID: "Classification",
};
type SectionChanges = Partial<Record<Section["key"], Values | EditableRow[]>>;
class RequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly blockers?: Title["blockers"],
    readonly fieldPath?: (string | number)[],
  ) {
    super(message);
  }
}

function initialSection(
  title: Title,
  section: Section,
): Values | EditableRow[] {
  const data = title[section.key];
  if (Array.isArray(data)) {
    return data.map((value, index) => ({
      key:
        "id" in value && typeof value.id === "string"
          ? value.id
          : String(index),
      values: value,
    }));
  }
  if (data) return data;
  return Object.fromEntries(
    section.fields
      .filter((field) => field.options && field.required)
      .map((field) => [field.key, field.options?.[0]]),
  );
}

function requestFailure(error: unknown) {
  return error instanceof Error
    ? error.message
    : "The catalogue request could not be completed.";
}

export function CanonicalCatalogueEditor({
  initial,
  taxonomy,
  canEdit,
  canEditBiography,
  canReview,
  canPublish,
  canDelete,
  canCleanupArtwork = false,
  publicUrl,
  canCreateChildren = false,
  showGameContent = false,
  initialGameChild,
}: {
  initial: Title;
  taxonomy: readonly TaxonomyTerm[];
  canEdit: boolean;
  canEditBiography: boolean;
  canReview: boolean;
  canPublish: boolean;
  canDelete: boolean;
  canCleanupArtwork?: boolean;
  publicUrl: string;
  canCreateChildren?: boolean;
  showGameContent?: boolean;
  initialGameChild?: GameChildReference | undefined;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(initial);
  const [tab, setTab] = useState<Tab>(
    initial.type === "GAME" && showGameContent ? gameContentTab : "Overview",
  );
  const [childDirty, setChildDirty] = useState(false);
  useGameContentLeaveGuard(childDirty);
  function navigateTab(name: Tab) {
    if (
      name === tab ||
      (childDirty && !window.confirm("Discard unsaved game content changes?"))
    )
      return;
    setTab(name);
  }
  const [taxonomyKind, setTaxonomyKind] = useState<"genres" | "keywords">(
    "genres",
  );
  const [changes, setChanges] = useState<SectionChanges>({});
  const [biographyEdits, setBiographyEdits] = useState<Record<string, string>>(
    {},
  );
  const [working, setWorking] = useState<string>();
  const writeInFlight = useRef(false);
  const readinessRequest = useRef<AbortController>(undefined);
  const [checkingReadiness, setCheckingReadiness] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [override, setOverride] = useState(false);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [childRefreshKey, setChildRefreshKey] = useState(0);
  const endpoint = `/api/content/catalogue/${title.id}`;
  const dirtySections = Object.values(sections)
    .flat()
    .filter((section) => {
      const value = changes[section.key];
      return (
        value !== undefined &&
        JSON.stringify(sectionValue(section, value)) !==
          JSON.stringify(sectionValue(section, initialSection(title, section)))
      );
    });
  const people = new Map(title.people.map((person) => [person.id, person]));
  const creditedIds = new Set(
    Array.isArray(changes.credits)
      ? changes.credits.map(({ values }) => values.personId)
      : title.credits.map(({ personId }) => personId),
  );
  const personBiographies = title.people.flatMap((person) => {
    const text = biographyEdits[person.id];
    if (text === undefined || !creditedIds.has(person.id)) return [];
    const biography = text.trim() || null;
    return biography === (person.biography?.trim() || null)
      ? []
      : [{ personId: person.id, revision: person.revision, biography }];
  });
  const dirty = dirtySections.length > 0 || personBiographies.length > 0;
  const editedDetails =
    changes.details && !Array.isArray(changes.details)
      ? changes.details
      : title.details;
  const editedTitle = editedDetails.title;
  const missingTitle = typeof editedTitle !== "string" || !editedTitle.trim();
  const readinessBlockers =
    missingTitle && !title.blockers.includes("TITLE_REQUIRED")
      ? (["TITLE_REQUIRED", ...title.blockers] as const)
      : title.blockers;

  useEffect(() => {
    if (!dirty || childDirty) return;
    function confirmNavigation(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", confirmNavigation);
    return () => window.removeEventListener("beforeunload", confirmNavigation);
  }, [dirty, childDirty]);

  const request = useCallback(
    async <T,>(body: object): Promise<T> => {
      const { id: _clientId, ...payload } = body as { id?: string } & Record<
        string,
        unknown
      >;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as
        | { ok: true; data: T }
        | {
            ok: false;
            error: string;
            code: string;
            blockers?: Title["blockers"];
            fieldPath?: (string | number)[];
          };
      if (!result.ok)
        throw new RequestError(
          result.error,
          result.code,
          result.blockers,
          result.fieldPath,
        );
      return result.data;
    },
    [endpoint],
  );

  const updatePoster = useCallback(
    (ready: boolean, previewUrl: string | null, pending: boolean) => {
      setTitle((current) => {
        const hasBlocker = current.blockers.includes("POSTER_REQUIRED");
        const posterUrl = ready ? previewUrl : null;
        if (
          hasBlocker === !ready &&
          current.posterUrl === posterUrl &&
          current.posterPending === pending
        )
          return current;
        return {
          ...current,
          posterUrl,
          posterPending: pending,
          blockers: ready
            ? current.blockers.filter((code) => code !== "POSTER_REQUIRED")
            : [...current.blockers, "POSTER_REQUIRED"],
        };
      });
    },
    [],
  );

  async function execute(body: object, label: string) {
    if (writeInFlight.current) return;
    writeInFlight.current = true;
    readinessRequest.current?.abort();
    setWorking(label);
    setError(undefined);
    setMessage(undefined);
    try {
      setTitle(await request<Title>({ ...body, revision: title.revision }));
      setChanges({});
      setBiographyEdits({});
      setOverride(false);
      setPublishDialogOpen(false);
      if (label === "Publishing…" || label === "Unpublishing…") {
        setChildRefreshKey((current) => current + 1);
      }
      if (label === "Deleting…") {
        router.replace("/content/catalogue?visibility=deleted");
        router.refresh();
        return;
      }
      const unifiedCount = title.unifiedPublishCandidates.length;
      setMessage(
        label === "Saving…"
          ? "Catalogue changes saved."
          : label === "Publishing…"
            ? unifiedCount > 0
              ? "Title and reviewed additional content published."
              : "Title published."
            : label === "Approving…"
              ? "Editorial review approved."
              : "Title moved to draft.",
      );
    } catch (cause) {
      setError(requestFailure(cause));
      if (cause instanceof RequestError) {
        setConflict(cause.code === "STALE");
        const [, sectionKey, rowOrField, rowField] = cause.fieldPath ?? [];
        if (sectionKey) {
          const destination = tabs.find((name) =>
            sections[name].some(({ key }) => key === sectionKey),
          );
          if (destination) {
            const section = sections[destination].find(
              ({ key }) => key === sectionKey,
            );
            const field = section?.fields.find(
              ({ key }) => key === (rowField ?? rowOrField),
            );
            const item =
              typeof rowOrField === "number"
                ? ` · Entry ${rowOrField + 1}`
                : "";
            setTab(destination);
            if (sectionKey === "genres" || sectionKey === "keywords")
              setTaxonomyKind(sectionKey);
            setError(
              `${section?.title ?? destination}${item}${field ? ` · ${field.label}` : ""}. ${cause.message}`,
            );
          }
        }
        if (
          cause.blockers &&
          body &&
          "action" in body &&
          body.action === "save"
        ) {
          setError(
            [
              cause.message,
              ...cause.blockers.map((code) => blockerLabels[code]),
            ].join(" "),
          );
        } else if (cause.blockers) {
          setTitle((current) => ({
            ...current,
            blockers: cause.blockers ?? current.blockers,
          }));
        }
      }
    } finally {
      writeInFlight.current = false;
      setWorking(undefined);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || working || !canEdit || conflict || missingTitle) return;
    const payload: Record<string, unknown> = {};
    for (const section of dirtySections) {
      const value = changes[section.key];
      if (value === undefined) continue;
      const data = sectionValue(section, value);
      if (section.key === "franchises") Object.assign(payload, data);
      else payload[section.key] = data;
    }
    if (personBiographies.length) payload.personBiographies = personBiographies;
    void execute({ action: "save", changes: payload }, "Saving…");
  }

  function creditPerson(credit: Values) {
    return typeof credit.personId === "string"
      ? people.get(credit.personId)
      : undefined;
  }

  function renderBiography(credit: Values) {
    const person = creditPerson(credit);
    if (!person)
      return credit.personId ? (
        <p className="text-xs text-foreground-secondary">
          Save this credit to view the person’s catalogue biography.
        </p>
      ) : null;
    const editable = canEditBiography && canEdit && !conflict;
    return (
      <div className="space-y-2 border-t border-border-subtle pt-3">
        <label className="grid gap-1.5 text-sm font-medium">
          Biography
          <textarea
            aria-label={`Biography for ${person.name}`}
            className="min-h-28 w-full resize-y rounded-md border border-border-default bg-surface-1 px-3 py-2 text-sm font-normal"
            value={biographyEdits[person.id] ?? person.biography ?? ""}
            readOnly={!editable || !!working}
            maxLength={100000}
            placeholder="No biography on file"
            onChange={(event) => {
              const { value } = event.target;
              setBiographyEdits((current) => ({
                ...current,
                [person.id]: value,
              }));
              setMessage(undefined);
            }}
          />
        </label>
        {editable && (
          <p className="text-xs text-foreground-secondary">
            Saving this shared biography updates it for every title that credits{" "}
            {person.name}.
          </p>
        )}
      </div>
    );
  }

  const readReadiness = useCallback(
    async (signal?: AbortSignal) => {
      const response = await fetch(endpoint, {
        cache: "no-store",
        signal: signal ?? null,
      });
      const result = (await response.json()) as {
        data?: Title;
        error?: string;
      };
      if (!response.ok || !result.data)
        throw new Error(result.error ?? "Readiness could not be checked.");
      if (signal?.aborted || writeInFlight.current) return false;
      const updated = result.data;
      if (updated.revision !== title.revision) {
        setConflict(true);
        setError(
          "This title was updated elsewhere. Reload to see the latest saved version.",
        );
        return false;
      }
      setTitle((current) =>
        current.revision === updated.revision ? updated : current,
      );
      return true;
    },
    [endpoint, title.revision],
  );

  useEffect(() => {
    if (dirty || working || checkingReadiness || conflict) return;
    const controller = new AbortController();
    let checking = false;
    async function refresh() {
      if (checking || document.visibilityState !== "visible") return;
      checking = true;
      try {
        await readReadiness(controller.signal);
      } catch {
        // A background check is best effort. The manual check surfaces errors.
      } finally {
        checking = false;
      }
    }
    const check = () => void refresh();
    const timer = title.posterPending
      ? window.setInterval(check, 5_000)
      : undefined;
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [
    dirty,
    working,
    checkingReadiness,
    conflict,
    readReadiness,
    title.posterPending,
  ]);

  useEffect(() => () => readinessRequest.current?.abort(), []);

  async function refreshReadiness() {
    if (writeInFlight.current || readinessRequest.current) return;
    if (missingTitle) {
      setTab("Overview");
      return;
    }
    const controller = new AbortController();
    readinessRequest.current = controller;
    setCheckingReadiness(true);
    setError(undefined);
    try {
      if (await readReadiness(controller.signal))
        setMessage("Publication requirements checked.");
    } catch (error) {
      if (!controller.signal.aborted) setError(requestFailure(error));
    } finally {
      readinessRequest.current = undefined;
      setCheckingReadiness(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <Link
        href="/content/catalogue"
        className="inline-flex items-center gap-2 text-sm text-foreground-secondary hover:underline"
        onClick={(event) => {
          if (
            dirty &&
            !childDirty &&
            !window.confirm("Discard your unsaved catalogue changes?")
          )
            event.preventDefault();
        }}
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Catalogue Library
      </Link>
      <header className="flex items-start gap-4 border-b border-border-default pb-5 sm:gap-5">
        <button
          type="button"
          aria-label="Open artwork and media"
          className="shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
          onClick={() => navigateTab("Media")}
        >
          <PreviewImage
            src={title.posterUrl}
            title=""
            className="w-16 sm:w-24"
          />
        </button>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-sm text-foreground-secondary">
            {readable(title.type)}
          </p>
          <h1 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">
            {title.details.title || "Untitled"}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={
                title.publicationStatus === "PUBLISHED" ? "success" : "neutral"
              }
            >
              {publicationLabels[title.publicationStatus]}
            </Badge>
            <Badge
              variant={
                title.reviewStatus === "APPROVED" ? "success" : "warning"
              }
            >
              {reviewLabels[title.reviewStatus]}
            </Badge>
          </div>
          {title.publicationStatus === "PUBLISHED" && (
            <Link
              href={publicUrl}
              className="inline-flex items-center gap-2 text-sm hover:underline"
              target="_blank"
              rel="noreferrer"
            >
              Open public page{" "}
              <ExternalLink className="size-4" aria-hidden="true" />
            </Link>
          )}
        </div>
      </header>
      <section
        aria-labelledby="publication-heading"
        className="space-y-3 rounded-lg border border-border-default bg-surface-1 p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 id="publication-heading" className="font-medium">
              Publish to the catalogue
            </h2>
            {title.publicationStatus === "DRAFT" && (
              <p className="text-sm text-foreground-secondary">
                Save the title details, get editorial approval, and publish when
                the poster is ready.
              </p>
            )}
            {readinessBlockers.length ? (
              <ul
                aria-label="Publication requirements to complete"
                className="mt-2 list-disc space-y-1 pl-4 text-sm text-foreground-secondary"
              >
                {readinessBlockers.map((code) => {
                  const destination = blockerTabs[code];
                  return (
                    <li key={code}>
                      {code === "POSTER_REQUIRED" && title.posterPending
                        ? "The title poster is processing."
                        : blockerLabels[code]}
                      {destination && (
                        <button
                          type="button"
                          className="ml-2 font-medium text-foreground underline underline-offset-2"
                          onClick={() => navigateTab(destination)}
                        >
                          Open {destination}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="flex items-center gap-2 text-sm text-foreground-secondary">
                <Check className="size-4" aria-hidden="true" />
                {title.publicationStatus === "PUBLISHED"
                  ? "This title is public."
                  : "Publication requirements met."}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={!!working || checkingReadiness || conflict}
              onClick={() => void refreshReadiness()}
            >
              <RefreshCw
                className={checkingReadiness ? "size-4 animate-spin" : "size-4"}
                aria-hidden="true"
              />
              {checkingReadiness ? "Checking…" : "Check readiness"}
            </Button>
            {canReview &&
              title.publicationStatus === "DRAFT" &&
              title.reviewStatus !== "APPROVED" && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={
                    !!working ||
                    dirty ||
                    conflict ||
                    title.blockers.some(
                      (code) =>
                        code !== "REVIEW_REQUIRED" &&
                        code !== "POSTER_REQUIRED",
                    )
                  }
                  onClick={() => {
                    if (
                      window.confirm(
                        "Approve the saved title details? The title will stay unpublished until someone publishes it.",
                      )
                    )
                      void execute(
                        { action: "approve", confirmed: true },
                        "Approving…",
                      );
                  }}
                >
                  Approve review
                </Button>
              )}
            {canPublish &&
              (title.publicationStatus === "DRAFT" ||
                title.publicationStatus === "PUBLISHED") && (
                <Button
                  type="button"
                  variant={
                    title.publicationStatus === "PUBLISHED"
                      ? "secondary"
                      : "primary"
                  }
                  disabled={
                    !!working ||
                    dirty ||
                    conflict ||
                    (title.publicationStatus === "DRAFT" &&
                      title.blockers.length > 0)
                  }
                  onClick={() => {
                    const publish = title.publicationStatus === "DRAFT";
                    if (publish && title.unifiedPublishCandidates.length > 0) {
                      setPublishDialogOpen(true);
                      return;
                    }
                    if (
                      window.confirm(
                        publish
                          ? "Publish this title to the public catalogue?"
                          : "Unpublish this title? It will return to draft and disappear from the public catalogue.",
                      )
                    )
                      void execute(
                        {
                          action: publish ? "publish" : "unpublish",
                          confirmed: true,
                        },
                        publish ? "Publishing…" : "Unpublishing…",
                      );
                  }}
                >
                  {title.publicationStatus === "PUBLISHED"
                    ? "Unpublish"
                    : "Publish title"}
                </Button>
              )}
            {canDelete && (
              <Button
                type="button"
                variant="destructive"
                disabled={!!working || dirty || conflict}
                onClick={() => {
                  if (
                    window.confirm(
                      `Delete “${title.details.title}” from the catalogue? It will be removed from the public site and can be restored as unpublished from Catalogue Library.`,
                    )
                  ) {
                    void execute(
                      { action: "delete", confirmed: true },
                      "Deleting…",
                    );
                  }
                }}
              >
                {working === "Deleting…" ? working : "Delete title"}
              </Button>
            )}
          </div>
        </div>
        {dirty && !missingTitle && (
          <p className="text-xs text-foreground-secondary">
            Readiness checks the saved details. Save your changes to include
            them.
          </p>
        )}
        {!canReview &&
          title.reviewStatus !== "APPROVED" &&
          title.publicationStatus === "DRAFT" && (
            <p className="text-sm text-foreground-secondary">
              An admin with review permission must approve this title.
            </p>
          )}
        {!canPublish && title.publicationStatus === "DRAFT" && (
          <p className="text-sm text-foreground-secondary">
            An admin with publishing permission can make this title public.
          </p>
        )}
      </section>
      <nav
        aria-label="Catalogue editor sections"
        className="flex gap-1 overflow-auto border-b border-border-default"
      >
        {tabs
          .filter((name) => name !== gameContentTab || title.type === "GAME")
          .map((name) => (
            <button
              key={name}
              type="button"
              aria-current={tab === name ? "true" : undefined}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${tab === name ? "border-accent font-medium" : "border-transparent text-foreground-secondary hover:text-foreground"}`}
              onClick={() => navigateTab(name)}
            >
              {name}
              {(sections[name].some((section) =>
                dirtySections.includes(section),
              ) ||
                (name === "People" && personBiographies.length > 0)) && (
                <span
                  aria-hidden="true"
                  title="Unsaved changes"
                  className="ml-2 inline-block size-1.5 rounded-full bg-accent align-middle"
                />
              )}
            </button>
          ))}
      </nav>
      <p className="text-sm text-foreground-secondary">
        {tabDescriptions[tab]}
      </p>
      {tab === gameContentTab && (
        <GameChildManager
          key={`${title.id}:${childRefreshKey}`}
          parentTitleId={title.id}
          initialChild={initialGameChild}
          canCreate={
            canCreateChildren &&
            ["DRAFT", "PUBLISHED"].includes(title.publicationStatus)
          }
          canEdit={canEdit}
          canPublish={canPublish}
          canDelete={canDelete}
          onDirtyChange={setChildDirty}
          onNavigateToRelationships={() => navigateTab("Relationships")}
        />
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-border-default p-3 text-sm">
          <p role="alert">{error}</p>
          {conflict && (
            <Button
              size="sm"
              variant="secondary"
              type="button"
              onClick={() => {
                if (
                  !dirty ||
                  window.confirm("Reload and discard your unsaved changes?")
                )
                  window.location.reload();
              }}
            >
              Reload title
            </Button>
          )}
        </div>
      )}
      {tab === "Media" && (
        <MediaProcessingStatus
          draftId={title.id}
          request={request}
          allowProviderUrl={canEdit}
          allowArtworkCleanup={canCleanupArtwork}
          onPosterReady={updatePoster}
        />
      )}
      {tab === "Relationships" && title.incomingRelations.length > 0 && (
        <section className="space-y-2 rounded-lg border border-border-default bg-surface-1 p-4">
          <h2 className="font-medium">Relationships from other titles</h2>
          <ul className="space-y-2 text-sm">
            {title.incomingRelations.map(({ id, source, type }) => (
              <li key={id} className="flex flex-wrap items-center gap-2">
                <Link
                  className="hover:underline"
                  href={`/content/catalogue/${source.id}`}
                  onClick={(event) => {
                    if (
                      dirty &&
                      !window.confirm("Discard your unsaved catalogue changes?")
                    )
                      event.preventDefault();
                  }}
                >
                  {source.title}
                </Link>
                <span className="text-foreground-secondary">
                  {readable(type)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <form
        onSubmit={save}
        className="space-y-4"
        hidden={tab === gameContentTab}
      >
        {tab === "Classification" && (
          <div
            className="flex gap-1 border-b border-border-subtle pb-2"
            aria-label="Classification sections"
          >
            {(["genres", "keywords"] as const).map((kind) => (
              <Button
                key={kind}
                size="sm"
                variant={kind === taxonomyKind ? "secondary" : "ghost"}
                aria-pressed={kind === taxonomyKind}
                onClick={() => setTaxonomyKind(kind)}
              >
                {kind === "genres" ? "Genres" : "Discovery keywords"}
              </Button>
            ))}
          </div>
        )}
        {sections[tab]
          .filter(
            (section) =>
              (!section.only || section.only === title.type) &&
              (tab !== "Classification" || section.key === taxonomyKind) &&
              (section.key !== "availability" ||
                title.type !== "GAME" ||
                title.availability.length > 0),
          )
          .map((section) => {
            const rating = section.key === "rating";
            const value =
              changes[section.key] ??
              (rating && override && title.ageRatingSource === "AUTOMATIC"
                ? {
                    normalizedAgeRating: title.rating.normalizedAgeRating,
                    effectiveCertification: null,
                    effectiveCertificationCountry: null,
                    effectiveCertificationSystem: null,
                  }
                : initialSection(title, section));
            const disabled = !canEdit || !!working || (rating && !override);
            const onChange = (next: Values | EditableRow[]) => {
              setMessage(undefined);
              setChanges((current) => ({ ...current, [section.key]: next }));
            };
            return (
              <section
                key={section.key}
                className="space-y-3 rounded-lg border border-border-default bg-surface-1 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-medium">{section.title}</h2>
                  {rating && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge>{readable(title.ageRatingSource)}</Badge>
                      {canEdit && !override && (
                        <Button
                          size="sm"
                          type="button"
                          variant="secondary"
                          onClick={() => setOverride(true)}
                        >
                          Override age rating
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                {section.description && (
                  <p className="text-sm text-foreground-secondary">
                    {section.description}
                  </p>
                )}
                {section.key === "details" && missingTitle && (
                  <p role="alert" className="text-sm text-danger">
                    Enter a title before saving.
                  </p>
                )}
                {rating && override && (
                  <p className="text-sm text-foreground-secondary">
                    Choose the age shown in TownHawll. Only include a
                    certification if it supports your rating.
                  </p>
                )}
                {Array.isArray(value) &&
                (section.key === "genres" || section.key === "keywords") ? (
                  <TaxonomySelector
                    kind={section.key}
                    terms={taxonomy}
                    type={title.type}
                    adminConfirmedAnime={editedDetails.isAnime === true}
                    catalogue={{
                      disabled: disabled || conflict,
                      selected: value.flatMap(({ values: { id, name } }) =>
                        typeof id === "string" && typeof name === "string"
                          ? [{ id, name }]
                          : [],
                      ),
                      onToggle: (id, name) =>
                        onChange(
                          value.some((row) => row.key === id)
                            ? value.filter((row) => row.key !== id)
                            : [...value, { key: id, values: { id, name } }],
                        ),
                    }}
                  />
                ) : Array.isArray(value) ? (
                  <CatalogueRows
                    rows={value}
                    fields={section.fields}
                    endpoint={endpoint}
                    disabled={disabled}
                    addLabel={section.add ?? "Add entry"}
                    onChange={onChange}
                    layout={
                      tab === "People"
                        ? "people"
                        : tab === "Relationships"
                          ? "relationships"
                          : undefined
                    }
                    renderPortrait={
                      section.key === "credits"
                        ? (credit) => (
                            <PreviewImage
                              src={creditPerson(credit)?.portraitUrl ?? null}
                              title=""
                              className="w-10 sm:w-12"
                            />
                          )
                        : undefined
                    }
                    renderExtra={
                      section.key === "credits" ? renderBiography : undefined
                    }
                  />
                ) : (
                  <CatalogueFields
                    fields={section.fields}
                    values={value}
                    endpoint={endpoint}
                    disabled={disabled}
                    onChange={onChange}
                  />
                )}
              </section>
            );
          })}
        {canEdit && (
          <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t border-border-default bg-surface-1 p-3">
            <p role="status" className="text-sm text-foreground-secondary">
              {working
                ? undefined
                : dirty
                  ? "Unsaved changes"
                  : (message ?? "All changes saved")}
            </p>
            <div className="flex flex-wrap gap-2">
              {dirty && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={!!working}
                  onClick={() => {
                    if (
                      !window.confirm(
                        "Discard all unsaved changes to this title?",
                      )
                    )
                      return;
                    setChanges({});
                    setBiographyEdits({});
                    setOverride(false);
                    if (!conflict) setError(undefined);
                    setMessage("Unsaved changes discarded.");
                  }}
                >
                  Discard changes
                </Button>
              )}
              <Button
                type="submit"
                disabled={!!working || !dirty || conflict || missingTitle}
              >
                <Save className="size-4" aria-hidden="true" />
                {working === "Saving…" ? working : "Save changes"}
              </Button>
            </div>
          </div>
        )}
      </form>
      {publishDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="unified-publish-heading"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-lg rounded-md border border-border-default bg-surface-base p-5 shadow-xl">
            <h2
              id="unified-publish-heading"
              className="text-base font-semibold text-foreground-primary"
            >
              Publish {title.details.title}
            </h2>
            <p className="mt-1.5 text-sm text-foreground-secondary">
              This will publish the game and its reviewed additional content.
            </p>
            <ul className="mt-3 max-h-60 space-y-1.5 overflow-y-auto rounded-md border border-border-subtle bg-surface-subtle/40 p-3 text-sm text-foreground-primary">
              {title.unifiedPublishCandidates.map((item) => {
                const kindLabel =
                  item.destination === "GAME_VERSION"
                    ? "Version"
                    : item.destination === "GAME_EDITION"
                      ? "Edition"
                      : "DLC";
                return (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="truncate font-medium">{item.name}</span>
                    <span className="shrink-0 text-xs text-foreground-secondary">
                      {kindLabel}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-foreground-secondary">
              {(() => {
                const versions = title.unifiedPublishCandidates.filter(
                  (item) => item.destination === "GAME_VERSION",
                ).length;
                const editions = title.unifiedPublishCandidates.filter(
                  (item) => item.destination === "GAME_EDITION",
                ).length;
                const addOns = title.unifiedPublishCandidates.filter(
                  (item) => item.destination === "GAME_ADD_ON",
                ).length;
                const parts = ["1 game"];
                if (versions > 0) {
                  parts.push(
                    `${versions} ${versions === 1 ? "version" : "versions"}`,
                  );
                }
                if (editions > 0) {
                  parts.push(
                    `${editions} ${editions === 1 ? "edition" : "editions"}`,
                  );
                }
                if (addOns > 0) {
                  parts.push(`${addOns} DLC`);
                }
                return parts.join(" · ");
              })()}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={!!working}
                onClick={() => setPublishDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={!!working}
                onClick={() =>
                  void execute(
                    {
                      action: "publish",
                      confirmed: true,
                      expectedImportedChildIds:
                        title.unifiedPublishCandidates.map((item) => item.id),
                    },
                    "Publishing…",
                  )
                }
              >
                {working === "Publishing…" ? "Publishing…" : "Publish all"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
