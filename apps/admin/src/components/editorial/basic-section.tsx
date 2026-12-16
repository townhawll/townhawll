"use client";
import { useState } from "react";
import { X } from "lucide-react";
import { AnimeChoice } from "./anime-choice";
import { readable } from "../catalogue/catalogue-fields";
import { OverviewEditor } from "./overview-editor";
import { comparisonKey } from "@townhawll/integrations/normalization";
import { titlePath } from "@townhawll/content/title-slugs";
import { editorialSlug } from "@townhawll/content/editorial";
import { editorialField, missing, values } from "@townhawll/content/editorial";
import {
  fieldValue,
  EditorButton as Button,
  TextField,
  SelectField,
  ReleaseField,
  SectionHeading,
  Group,
  Field,
  type SectionProps,
} from "./fields";

export function BasicSection({
  candidate,
  document,
  edits,
  onChange,
  issuePaths,
  enrichment,
  contentTypeLabel,
  onChangeContentType,
}: SectionProps & {
  contentTypeLabel?: string | undefined;
  onChangeContentType?: (() => void) | undefined;
}) {
  const title = candidate.title,
    source = document.source.title.mappings[0]!,
    [alias, setAlias] = useState(""),
    [aliasLanguage, setAliasLanguage] = useState(""),
    [aliasLimit, setAliasLimit] = useState(8);
  const resolvedContentType =
    title.type === "GAME"
      ? (contentTypeLabel ??
        readable(
          edits.changes.gameMetadata?.gameType ?? title.metadata.gameType,
        ))
      : undefined;
  const changeTitle = (patch: NonNullable<typeof edits.changes.title>) =>
    onChange({
      ...edits,
      changes: {
        ...edits.changes,
        title: { ...edits.changes.title, ...patch },
      },
    });
  return (
    <div className="space-y-6">
      <SectionHeading title="Basic information" />
      {resolvedContentType && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-1 px-3 py-2 text-sm">
          <p className="text-foreground-secondary">
            Content type:{" "}
            <span className="font-medium text-foreground">
              {resolvedContentType}
            </span>
          </p>
          {onChangeContentType && (
            <Button size="sm" variant="ghost" onClick={onChangeContentType}>
              Change type
            </Button>
          )}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Title"
          invalid={!!issuePaths?.includes("canonical.title")}
          value={edits.canonical.title}
          onChange={(value) =>
            onChange({
              ...edits,
              canonical: { ...edits.canonical, title: value },
            })
          }
        />
        <TextField
          label="Original title"
          value={fieldValue(title.originalTitle) ?? ""}
          onChange={(value) =>
            changeTitle({
              originalTitle: value.trim()
                ? editorialField(value, source)
                : missing,
            })
          }
        />
      </div>
      <OverviewEditor
        document={document}
        edits={edits}
        onChange={onChange}
        {...(enrichment ? { enrichment } : {})}
      />
      <AnimeChoice
        value={fieldValue(title.isAnime) ?? null}
        invalid={!!issuePaths?.includes("changes.title.isAnime")}
        onChange={(value) =>
          changeTitle({ isAnime: editorialField(value, source) })
        }
      />
      <Group title="Release">
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
          <ReleaseField
            source={source}
            field={title.primaryReleaseDate}
            onChange={(primaryReleaseDate) =>
              changeTitle({ primaryReleaseDate })
            }
          />
          {title.type === "MOVIE" ? (
            <SelectField
              label="Status"
              value={title.metadata.status}
              options={
                [
                  "UNKNOWN",
                  "PLANNED",
                  "IN_PRODUCTION",
                  "POST_PRODUCTION",
                  "RELEASED",
                  "CANCELED",
                ] as const
              }
              onChange={(status) =>
                onChange({
                  ...edits,
                  changes: {
                    ...edits.changes,
                    movie: { ...edits.changes.movie, status },
                  },
                })
              }
            />
          ) : title.type === "SERIES" ? (
            <SelectField
              label="Status"
              value={title.metadata.status}
              options={
                [
                  "UNKNOWN",
                  "PLANNED",
                  "IN_PRODUCTION",
                  "RETURNING",
                  "ENDED",
                  "CANCELED",
                ] as const
              }
              onChange={(status) =>
                onChange({
                  ...edits,
                  changes: {
                    ...edits.changes,
                    series: { ...edits.changes.series, status },
                  },
                })
              }
            />
          ) : (
            <SelectField
              label="Status"
              value={title.metadata.releaseStatus}
              options={
                [
                  "UNKNOWN",
                  "UPCOMING",
                  "RELEASED",
                  "EARLY_ACCESS",
                  "DELAYED",
                  "CANCELLED",
                ] as const
              }
              onChange={(releaseStatus) =>
                onChange({
                  ...edits,
                  changes: {
                    ...edits.changes,
                    gameMetadata: {
                      ...edits.changes.gameMetadata,
                      releaseStatus,
                    },
                  },
                })
              }
            />
          )}
        </div>
      </Group>
      <details className="border-t border-border-subtle pt-4">
        <summary className="text-[13px] font-medium">
          Alternative titles{" "}
          <span className="ml-1 text-xs font-normal text-foreground-muted">
            {values(title.aliases).length}
          </span>
        </summary>
        <div className="space-y-3 pt-3">
          <ul className="flex flex-wrap gap-1.5">
            {values(title.aliases)
              .slice(0, aliasLimit)
              .map((item, index) => (
                <li
                  key={`${item.normalizedKey}-${index}`}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-sm border border-border-subtle bg-surface-1 py-1 pr-1.5 pl-2 text-xs"
                >
                  <span>
                    {item.name}
                    {item.languageCode && (
                      <span className="ml-1 text-foreground-muted">
                        {item.languageCode}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="shrink-0 cursor-pointer rounded-sm p-0.5 text-foreground-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                    aria-label={`Remove alias ${item.name}`}
                    onClick={() =>
                      changeTitle({
                        aliases: editorialField(
                          values(title.aliases).filter((_, i) => i !== index),
                          source,
                        ),
                      })
                    }
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </li>
              ))}
          </ul>
          {values(title.aliases).length > aliasLimit && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setAliasLimit((value) => value + 12)}
            >
              Show {values(title.aliases).length - aliasLimit} more
            </Button>
          )}
          <div className="grid items-end gap-3 sm:grid-cols-[1fr_8rem_auto]">
            <TextField
              label="Add alternative title"
              value={alias}
              onChange={setAlias}
            />
            <TextField
              label="Language (optional)"
              value={aliasLanguage}
              maxLength={10}
              onChange={setAliasLanguage}
            />
            <Button
              variant="secondary"
              disabled={
                !alias.trim() ||
                comparisonKey(alias) === comparisonKey(edits.canonical.title) ||
                values(title.aliases).some(
                  (item) =>
                    comparisonKey(item.name) === comparisonKey(alias) &&
                    item.languageCode === (aliasLanguage || null),
                ) ||
                !!(
                  aliasLanguage &&
                  !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(aliasLanguage)
                )
              }
              onClick={() => {
                changeTitle({
                  aliases: editorialField(
                    [
                      ...values(title.aliases),
                      {
                        name: alias.trim(),
                        normalizedKey: comparisonKey(alias),
                        languageCode: aliasLanguage || null,
                        provenance: source,
                        sourceType: "EDITORIAL",
                      },
                    ],
                    source,
                  ),
                });
                setAlias("");
                setAliasLanguage("");
              }}
            >
              Add
            </Button>
          </div>
        </div>
      </details>
      <details
        open={issuePaths?.includes("canonical.slug") || undefined}
        className="border-t border-border-subtle pt-4 text-xs text-foreground-muted"
      >
        <summary className="font-medium text-foreground-secondary">
          URL & source
        </summary>
        <div className="mt-3 max-w-md">
          <Field
            label="Catalogue URL"
            help="Preview only. Assigned at catalogue creation, then kept stable. A collision receives a unique identifier."
          >
            {(id) => (
              <output
                id={id}
                className="block wrap-break-word rounded-md border border-border-subtle bg-surface-1 px-3 py-2 text-foreground"
              >
                {editorialSlug(document)
                  ? titlePath(title.type, editorialSlug(document))
                  : "Add a usable title and original release year to preview the URL."}
              </output>
            )}
          </Field>
        </div>
        <p className="mt-3">{document.source.title.title}</p>
        <p className="mt-1 text-[11px]">
          {source.identity.provider} / {source.identity.entity} /{" "}
          {source.identity.id} · fetched{" "}
          {new Date(source.fetchedAt).toLocaleString()}
        </p>
      </details>
    </div>
  );
}
