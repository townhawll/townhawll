"use client";
import { useState } from "react";
import { Input } from "@townhawll/ui";
import { FranchiseDiscovery } from "./franchise-discovery";
import { PeopleEditor } from "./people-editor";
import { editorialField, values, missing } from "@townhawll/content/editorial";
import { providerIdentityKey } from "@townhawll/integrations/identity";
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

const CHILD_RELATION_TYPES = new Set(["DLC", "EDITION"]);
const CHILD_RELATION_FIELDS = new Set([
  "dlcs",
  "expanded_games",
  "ports",
  "bundles",
  "version_parent",
  "forks",
]);

export function RelationshipsSection({
  document,
  candidate,
  edits,
  onChange,
  onLoadPerson,
  draftId,
  franchiseAi,
  onPrepareBiographies,
  biographiesPreparing = false,
  contributorRequestsDisabled = false,
  savingBiography,
  onAddFeatured,
  onReviewBiography,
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
          {...(onPrepareBiographies ? { onPrepareBiographies } : {})}
          biographiesPreparing={biographiesPreparing}
          contributorRequestsDisabled={contributorRequestsDisabled}
          savingBiography={savingBiography}
          {...(onAddFeatured ? { onAddFeatured } : {})}
          {...(onReviewBiography ? { onReviewBiography } : {})}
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
          <FranchiseDiscovery
            {...{ document, candidate, edits, onChange }}
            {...(draftId ? { draftId } : {})}
            {...(franchiseAi ? { franchiseAi } : {})}
          />
        </Group>
      )}
      {"game" in candidate &&
        view === "Relationships" &&
        (() => {
          const selfKey = providerIdentityKey(document.source.title.identity);
          const selectedCandidateIds = new Set(
            (edits.gameChildren ?? [])
              .map((child) => child.candidateId)
              .filter(Boolean),
          );
          const childIdentityKeys = new Set(
            (document.relatedGameCandidates ?? [])
              .filter((item) => selectedCandidateIds.has(item.id))
              .flatMap((item) =>
                item.claims.map(({ identity }) =>
                  providerIdentityKey(identity),
                ),
              ),
          );
          const independent = values(candidate.game.relationships).filter(
            (relation) => {
              if (
                CHILD_RELATION_TYPES.has(relation.type) ||
                CHILD_RELATION_FIELDS.has(relation.sourceField)
              )
                return false;
              const relatedIdentity =
                providerIdentityKey(relation.targetIdentity) === selfKey
                  ? relation.sourceIdentity
                  : relation.targetIdentity;
              return !childIdentityKeys.has(
                providerIdentityKey(relatedIdentity),
              );
            },
          );
          return (
            <Group title="Explicit related titles">
              {independent.map((relation, index) => {
                const relatedIdentity =
                  providerIdentityKey(relation.targetIdentity) === selfKey
                    ? relation.sourceIdentity
                    : relation.targetIdentity;
                return (
                  <div
                    className="flex flex-wrap items-end gap-3 border-b border-border-subtle pb-3"
                    key={`${relatedIdentity.id}-${index}`}
                  >
                    <p className="min-w-0 flex-1 text-sm">
                      {fieldValue(relation.relatedName) ?? relatedIdentity.id}
                      <span className="block text-xs text-foreground-muted">
                        Unresolved external title ·{" "}
                        {providerIdentityKey(relatedIdentity)}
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
                                independent.map((r, i) =>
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
                                independent.filter((_, i) => i !== index),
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
                );
              })}
              {!independent.length && (
                <p className="text-sm text-foreground-muted">
                  No explicit relationships. No placeholder titles will be
                  created.
                </p>
              )}
            </Group>
          );
        })()}
      {candidate.title.type === "SERIES" &&
        view === "Seasons" &&
        (() => {
          const allSeasons = values(
            edits.changes.seasons ?? document.source.seasons,
          );
          const excludedKeys = new Set(
            (edits.excludedSeasons ?? []).map(providerIdentityKey),
          );
          const includedSeasons = allSeasons.filter(
            (season) => !excludedKeys.has(providerIdentityKey(season.identity)),
          );
          const excludedSeasons = allSeasons.filter((season) =>
            excludedKeys.has(providerIdentityKey(season.identity)),
          );
          const excludeSeason = (
            identity: (typeof allSeasons)[number]["identity"],
          ) => {
            const key = providerIdentityKey(identity);
            if (excludedKeys.has(key)) return;
            onChange({
              ...edits,
              excludedSeasons: [...(edits.excludedSeasons ?? []), identity],
            });
          };
          const restoreSeason = (
            identity: (typeof allSeasons)[number]["identity"],
          ) => {
            const key = providerIdentityKey(identity);
            const next = (edits.excludedSeasons ?? []).filter(
              (item) => providerIdentityKey(item) !== key,
            );
            onChange({
              ...edits,
              ...(next.length
                ? { excludedSeasons: next }
                : { excludedSeasons: undefined }),
            });
          };
          return (
            <Group title={`Seasons (${includedSeasons.length})`}>
              {includedSeasons.map((season) => {
                const seasonKey = providerIdentityKey(season.identity);
                const update = (patch: Partial<typeof season>) =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      seasons: editorialField(
                        allSeasons.map((s) =>
                          providerIdentityKey(s.identity) === seasonKey
                            ? { ...s, ...patch }
                            : s,
                        ),
                        source,
                      ),
                    },
                  });
                return (
                  <div
                    className="flex items-start justify-between gap-3 border-b border-border-subtle py-3"
                    key={season.identity.id}
                  >
                    <details className="min-w-0 flex-1">
                      <summary className="cursor-pointer text-sm">
                        Season {season.seasonNumber} ·{" "}
                        {season.name ?? "Unnamed season"}
                      </summary>
                      <p className="mt-2 text-xs text-foreground-muted">
                        {seasonKey} · poster selection is in Media & Videos.
                      </p>
                      {season.averageEpisodeRuntime?.state === "known" && (
                        <p className="mt-2 text-xs text-foreground-muted">
                          Average episode runtime:{" "}
                          {season.averageEpisodeRuntime.value} min.{" "}
                          {season.averageEpisodeRuntime.evidence[0]}
                        </p>
                      )}
                      {season.overview?.state === "known" && (
                        <details className="mt-2 text-sm">
                          <summary className="cursor-pointer text-foreground-muted">
                            TMDB season overview (may contain spoilers)
                          </summary>
                          <p className="mt-2 whitespace-pre-wrap">
                            {season.overview.value}
                          </p>
                        </details>
                      )}
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <NumberField
                          label="Season number"
                          value={season.seasonNumber}
                          onChange={(number) => {
                            if (number !== null)
                              update({ seasonNumber: number });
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
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => excludeSeason(season.identity)}
                    >
                      Exclude season
                    </Button>
                  </div>
                );
              })}
              {!includedSeasons.length && (
                <p className="text-sm text-foreground-muted">
                  {allSeasons.length
                    ? "All imported seasons are excluded."
                    : "No season metadata supplied. Episodes are outside this editor."}
                </p>
              )}
              {excludedSeasons.length > 0 && (
                <details className="mt-4 rounded-md border border-border-subtle px-3 py-2">
                  <summary className="cursor-pointer text-xs font-medium text-foreground-secondary">
                    Excluded seasons ({excludedSeasons.length})
                  </summary>
                  <ul className="mt-2 divide-y divide-border-subtle">
                    {excludedSeasons.map((season) => (
                      <li
                        key={season.identity.id}
                        className="flex items-center justify-between gap-3 py-2 text-sm"
                      >
                        <span className="min-w-0 truncate text-foreground-secondary">
                          Season {season.seasonNumber} ·{" "}
                          {season.name ?? "Unnamed season"}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => restoreSeason(season.identity)}
                        >
                          Restore
                        </Button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Group>
          );
        })()}
    </div>
  );
}
