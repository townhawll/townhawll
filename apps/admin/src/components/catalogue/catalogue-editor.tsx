"use client";

import { ArrowLeft, Check, ExternalLink, Save } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge, Button } from "@townhawll/ui";
import type { CatalogueEditor as Title } from "@townhawll/content/catalogue-editor";
import { MediaProcessingStatus } from "../editorial/media-processing-status";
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
    "Activate a title poster with both CARD and MASTER variants.",
  METADATA_REQUIRED: "Save the metadata for this title type.",
  CLASSIFICATION_INVALID:
    "Resolve the incompatible genres or discovery keywords.",
};
type SectionChanges = Partial<Record<Section["key"], Values | EditableRow[]>>;
class RequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly blockers?: Title["blockers"],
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
  canEdit,
  canReview,
  canPublish,
  publicUrl,
}: {
  initial: Title;
  canEdit: boolean;
  canReview: boolean;
  canPublish: boolean;
  publicUrl: string;
}) {
  const [title, setTitle] = useState(initial);
  const [tab, setTab] = useState<Tab>("Overview");
  const [changes, setChanges] = useState<SectionChanges>({});
  const [working, setWorking] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [override, setOverride] = useState(false);
  const endpoint = `/api/content/catalogue/${title.id}`;
  const dirty = Object.keys(changes).length > 0;

  useEffect(() => {
    if (!dirty) return;
    function confirmNavigation(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", confirmNavigation);
    return () => window.removeEventListener("beforeunload", confirmNavigation);
  }, [dirty]);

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
          };
      if (!result.ok)
        throw new RequestError(result.error, result.code, result.blockers);
      return result.data;
    },
    [endpoint],
  );

  const updatePoster = useCallback((ready: boolean) => {
    setTitle((current) => {
      const hasBlocker = current.blockers.includes("POSTER_REQUIRED");
      if (hasBlocker === !ready) return current;
      return {
        ...current,
        blockers: ready
          ? current.blockers.filter((code) => code !== "POSTER_REQUIRED")
          : [...current.blockers, "POSTER_REQUIRED"],
      };
    });
  }, []);

  async function execute(body: object, label: string) {
    setWorking(label);
    setError(undefined);
    setMessage(undefined);
    try {
      setTitle(await request<Title>({ ...body, revision: title.revision }));
      setChanges({});
      setOverride(false);
      setMessage(
        label === "Saving…"
          ? "Catalogue changes saved."
          : label === "Publishing…"
            ? "Title published."
            : label === "Approving…"
              ? "Editorial review approved."
              : "Title moved to draft.",
      );
    } catch (cause) {
      setError(requestFailure(cause));
      if (cause instanceof RequestError) {
        setConflict(cause.code === "STALE");
        if (cause.blockers)
          setTitle((current) => ({
            ...current,
            blockers: cause.blockers ?? current.blockers,
          }));
      }
    } finally {
      setWorking(undefined);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || working || !canEdit || conflict) return;
    const payload: Record<string, unknown> = {};
    for (const section of Object.values(sections).flat()) {
      const value = changes[section.key];
      if (value !== undefined)
        payload[section.key] = sectionValue(section, value);
    }
    void execute({ action: "save", changes: payload }, "Saving…");
  }

  async function refreshReadiness() {
    setWorking("Checking…");
    setError(undefined);
    try {
      const response = await fetch(endpoint);
      const result = (await response.json()) as {
        data?: Title;
        error?: string;
      };
      if (!response.ok || !result.data)
        throw new Error(result.error ?? "Readiness could not be checked.");
      const updated = result.data;
      if (updated.revision === title.revision) {
        setTitle(updated);
        setMessage("Publication requirements checked.");
      } else {
        setConflict(true);
        setError(
          "This title changed while you were editing. Reload to see the latest version.",
        );
      }
    } catch (error) {
      setError(requestFailure(error));
    } finally {
      setWorking(undefined);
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
            !window.confirm("Discard your unsaved catalogue changes?")
          )
            event.preventDefault();
        }}
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Catalogue Library
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {title.details.title}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-foreground-secondary">
            <span>{readable(title.type)}</span>
            <Badge>{readable(title.publicationStatus)}</Badge>
            <span>Review · {readable(title.reviewStatus)}</span>
          </div>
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
      </header>
      <section
        aria-labelledby="publication-heading"
        className="space-y-3 rounded-lg border border-border-default bg-surface-1 p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 id="publication-heading" className="font-medium">
              Publication
            </h2>
            {title.blockers.length ? (
              <ul className="list-disc space-y-1 pl-4 text-sm text-foreground-secondary">
                {title.blockers.map((code) => (
                  <li key={code}>{blockerLabels[code]}</li>
                ))}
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
              disabled={!!working}
              onClick={() => void refreshReadiness()}
            >
              Check readiness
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
                        "Approve the current catalogue details for publication?",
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
          </div>
        </div>
        {dirty && (
          <p className="text-xs text-foreground-secondary">
            Save catalogue changes before changing publication status.
          </p>
        )}
      </section>
      <nav
        aria-label="Catalogue editor sections"
        className="flex gap-1 overflow-auto border-b border-border-default"
      >
        {tabs.map((name) => (
          <button
            key={name}
            type="button"
            aria-current={tab === name ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${tab === name ? "border-accent font-medium" : "border-transparent text-foreground-secondary hover:text-foreground"}`}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </nav>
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
      <form onSubmit={save} className="space-y-4">
        {sections[tab]
          .filter(
            (section) =>
              (!section.only || section.only === title.type) &&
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
            const onChange = (next: Values | EditableRow[]) =>
              setChanges((current) => ({ ...current, [section.key]: next }));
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
                {Array.isArray(value) ? (
                  <CatalogueRows
                    rows={value}
                    fields={section.fields}
                    endpoint={endpoint}
                    disabled={disabled}
                    addLabel={section.add ?? "Add entry"}
                    onChange={onChange}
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
              {message ?? (dirty ? "Unsaved changes" : "All changes saved")}
            </p>
            <Button type="submit" disabled={!!working || !dirty || conflict}>
              <Save className="size-4" aria-hidden="true" />
              {working === "Saving…" ? working : "Save changes"}
            </Button>
          </div>
        )}
      </form>
    </div>
  );
}
