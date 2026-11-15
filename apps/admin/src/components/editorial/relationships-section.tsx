"use client";
import { useState } from "react";
import { Input } from "@townhawll/ui";
import { PeopleEditor } from "./people-editor";
import { editorialField, values, missing } from "@townhawll/content/editorial";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { franchiseTypeSchema } from "@townhawll/integrations/catalogue-candidates";
import {
  fieldValue,
  EditorButton as Button,
  TextField,
  NumberField,
  SelectField,
  SectionHeading,
  Group,
  Field,
  type SectionProps,
} from "./fields";

export function RelationshipsSection({
  document,
  candidate,
  edits,
  onChange,
  onLoadPerson,
}: SectionProps) {
  const source = document.source.title.mappings[0]!;
  const [view, setView] = useState(
    candidate.title.type === "GAME" ? "Companies" : "Cast & crew",
  );
  return (
    <div className="space-y-6">
      <SectionHeading title="People & relationships" />
      <div
        className="flex flex-wrap gap-1 border-b border-border-subtle pb-2"
        role="group"
        aria-label="Relationship sections"
      >
        {[
          "Cast & crew",
          "Companies",
          "Relationships",
          ...(candidate.title.type === "SERIES" ? ["Seasons"] : []),
        ].map((label) => (
          <button
            type="button"
            key={label}
            aria-pressed={view === label}
            className={`min-h-8 cursor-pointer rounded-sm px-2.5 text-xs focus-visible:outline-2 focus-visible:outline-accent ${view === label ? "bg-surface-3 font-medium text-foreground" : "text-foreground-muted hover:text-foreground"}`}
            onClick={() => {
              setView(label);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {view === "Cast & crew" && (
        <PeopleEditor
          document={document}
          candidate={candidate}
          edits={edits}
          onChange={onChange}
          {...(onLoadPerson ? { onLoadPerson } : {})}
        />
      )}
      {view === "Companies" && (
        <Group title="Companies">
          {values(candidate.companies).map((company, index) => (
            <div
              key={`${company.identity.id}-${index}`}
              className="grid items-end gap-3 border-b border-border-subtle pb-3 sm:grid-cols-[1fr_12rem_auto]"
            >
              <TextField
                label="Company"
                value={company.name}
                onChange={(name) =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      companies: editorialField(
                        values(candidate.companies).map((c, i) =>
                          i === index ? { ...c, name } : c,
                        ),
                        source,
                      ),
                    },
                  })
                }
              />
              <SelectField
                label="Company role"
                value={company.role}
                options={
                  [
                    "DEVELOPER",
                    "PUBLISHER",
                    "PRODUCTION_COMPANY",
                    "STUDIO",
                    "NETWORK",
                  ] as const
                }
                onChange={(role) =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      companies: editorialField(
                        values(candidate.companies).map((c, i) =>
                          i === index ? { ...c, role } : c,
                        ),
                        source,
                      ),
                    },
                  })
                }
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      companies: editorialField(
                        values(candidate.companies).filter(
                          (_, i) => i !== index,
                        ),
                        source,
                      ),
                    },
                  })
                }
              >
                Remove
              </Button>
            </div>
          ))}
          {!values(candidate.companies).length && (
            <p className="text-sm text-foreground-muted">
              No company references supplied.
            </p>
          )}
        </Group>
      )}
      {view === "Relationships" && (
        <Group title="Franchises & collections">
          {values(candidate.franchises).map((franchise, index) => (
            <div
              className="flex flex-wrap items-end gap-3"
              key={providerIdentityKey(franchise.identity)}
            >
              <div className="min-w-0 flex-1 basis-48">
                <TextField
                  label="Name"
                  value={franchise.name}
                  onChange={(name) =>
                    onChange({
                      ...edits,
                      changes: {
                        ...edits.changes,
                        franchises: editorialField(
                          values(candidate.franchises).map((f, i) =>
                            i === index ? { ...f, name } : f,
                          ),
                          source,
                        ),
                      },
                    })
                  }
                />
              </div>
              <div className="w-40">
                <SelectField
                  label="Franchise type"
                  value={franchise.type ?? "FRANCHISE"}
                  options={franchiseTypeSchema.options}
                  onChange={(type) =>
                    onChange({
                      ...edits,
                      changes: {
                        ...edits.changes,
                        franchises: editorialField(
                          values(candidate.franchises).map((row, i) =>
                            i === index ? { ...row, type } : row,
                          ),
                          source,
                        ),
                      },
                    })
                  }
                />
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      franchises: editorialField(
                        values(candidate.franchises).filter(
                          (_, i) => i !== index,
                        ),
                        source,
                      ),
                    },
                  })
                }
              >
                Remove
              </Button>
            </div>
          ))}
          {!values(candidate.franchises).length && (
            <p className="text-sm text-foreground-muted">
              No franchise references supplied.
            </p>
          )}
        </Group>
      )}
      {"game" in candidate && view === "Relationships" && (
        <Group title="Explicit related titles">
          {values(candidate.game.relationships).map((relation, index) => (
            <div
              className="flex flex-wrap items-end gap-3 border-b border-border-subtle pb-3"
              key={`${relation.targetIdentity.id}-${index}`}
            >
              <p className="min-w-0 flex-1 text-sm">
                {fieldValue(relation.relatedName) ?? relation.targetIdentity.id}
                <span className="block text-xs text-foreground-muted">
                  Unresolved external title ·{" "}
                  {providerIdentityKey(relation.targetIdentity)}
                </span>
              </p>
              <SelectField
                label="Relationship"
                value={relation.type}
                options={
                  [
                    "DLC",
                    "EXPANSION",
                    "STANDALONE_EXPANSION",
                    "EDITION",
                    "REMAKE",
                    "REMASTER",
                    "SEQUEL",
                    "PREQUEL",
                    "SPIN_OFF",
                    "REBOOT",
                    "ADAPTATION",
                    "RELATED",
                  ] as const
                }
                onChange={(type) =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      game: {
                        ...edits.changes.game,
                        relationships: editorialField(
                          values(candidate.game.relationships).map((r, i) =>
                            i === index ? { ...r, type } : r,
                          ),
                          source,
                        ),
                      },
                    },
                  })
                }
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      game: {
                        ...edits.changes.game,
                        relationships: editorialField(
                          values(candidate.game.relationships).filter(
                            (_, i) => i !== index,
                          ),
                          source,
                        ),
                      },
                    },
                  })
                }
              >
                Remove
              </Button>
            </div>
          ))}
          {!values(candidate.game.relationships).length && (
            <p className="text-sm text-foreground-muted">
              No explicit relationships. No placeholder titles will be created.
            </p>
          )}
        </Group>
      )}
      {candidate.title.type === "SERIES" && view === "Seasons" && (
        <Group title="Seasons">
          {values(candidate.seasons).map((season, index) => {
            const update = (patch: Partial<typeof season>) =>
              onChange({
                ...edits,
                changes: {
                  ...edits.changes,
                  seasons: editorialField(
                    values(candidate.seasons).map((s, i) =>
                      i === index ? { ...s, ...patch } : s,
                    ),
                    source,
                  ),
                },
              });
            return (
              <details
                className="border-b border-border-subtle py-3"
                key={season.identity.id}
              >
                <summary className="cursor-pointer text-sm">
                  Season {season.seasonNumber} ·{" "}
                  {season.name ?? "Unnamed season"}
                </summary>
                <p className="mt-2 text-xs text-foreground-muted">
                  {providerIdentityKey(season.identity)} · poster selection is
                  in Media & Videos.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <NumberField
                    label="Season number"
                    value={season.seasonNumber}
                    onChange={(number) => {
                      if (number !== null) update({ seasonNumber: number });
                    }}
                  />
                  <TextField
                    label="Season name"
                    value={season.name ?? ""}
                    onChange={(name) => update({ name: name || null })}
                  />
                  <NumberField
                    label="Episode count"
                    value={fieldValue(season.episodeCount)}
                    onChange={(count) =>
                      update({
                        episodeCount:
                          count === null
                            ? missing
                            : editorialField(count, season.provenance),
                      })
                    }
                  />
                  <Field label="Air date">
                    {(id) => (
                      <Input
                        id={id}
                        type="date"
                        value={fieldValue(season.airDate) ?? ""}
                        onChange={(e) =>
                          update({
                            airDate: e.target.value
                              ? editorialField(
                                  e.target.value,
                                  season.provenance,
                                )
                              : missing,
                          })
                        }
                      />
                    )}
                  </Field>
                </div>
              </details>
            );
          })}
          {!values(candidate.seasons).length && (
            <p className="text-sm text-foreground-muted">
              No season metadata supplied. Episodes are outside this editor.
            </p>
          )}
        </Group>
      )}
    </div>
  );
}
