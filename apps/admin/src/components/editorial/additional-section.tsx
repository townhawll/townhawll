"use client";
import { Input } from "@townhawll/ui";
import {
  editorialField,
  editorialRequirements,
  missing,
  values,
} from "@townhawll/content/editorial";
import {
  Field,
  EditorButton as Button,
  fieldValue,
  TextField,
  NumberField,
  SelectField,
  SectionHeading,
  Group,
  type SectionProps,
} from "./fields";

export function AdditionalSection({
  document,
  candidate,
  edits,
  onChange,
}: SectionProps) {
  const title = candidate.title,
    source = document.source.title.mappings[0]!;
  const requirements = editorialRequirements({ ...document, edits }, true);
  const steam = document.gameSupplement;
  const referenceRows = values(steam?.systemRequirements ?? missing);
  const setRequirements = (rows: typeof requirements) =>
    onChange({ ...edits, changes: { ...edits.changes, requirements: rows } });
  return (
    <div className="space-y-6">
      <SectionHeading title="Additional details" />
      {title.type === "MOVIE" ? (
        <div className="max-w-xs">
          <NumberField
            label="Runtime (min)"
            min={1}
            value={fieldValue(title.metadata.runtimeMinutes)}
            onChange={(n) =>
              onChange({
                ...edits,
                changes: {
                  ...edits.changes,
                  movie: {
                    ...edits.changes.movie,
                    runtimeMinutes:
                      n === null ? missing : editorialField(n, source),
                  },
                },
              })
            }
          />
        </div>
      ) : title.type === "SERIES" ? (
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <NumberField
              label="Average episode runtime (min)"
              min={1}
              value={fieldValue(title.metadata.averageEpisodeRuntime)}
              onChange={(n) =>
                onChange({
                  ...edits,
                  changes: {
                    ...edits.changes,
                    series: {
                      ...edits.changes.series,
                      averageEpisodeRuntime:
                        n === null ? missing : editorialField(n, source),
                    },
                  },
                })
              }
            />
            {title.metadata.averageEpisodeRuntime.state === "known" &&
              title.metadata.averageEpisodeRuntime.evidence[0] && (
                <p className="text-xs text-foreground-muted">
                  {title.metadata.averageEpisodeRuntime.evidence[0]}
                </p>
              )}
          </div>
          <NumberField
            label="Seasons"
            value={fieldValue(title.metadata.numberOfSeasons)}
            onChange={(n) =>
              onChange({
                ...edits,
                changes: {
                  ...edits.changes,
                  series: {
                    ...edits.changes.series,
                    numberOfSeasons:
                      n === null ? missing : editorialField(n, source),
                  },
                },
              })
            }
          />
          <NumberField
            label="Episodes"
            value={fieldValue(title.metadata.numberOfEpisodes)}
            onChange={(n) =>
              onChange({
                ...edits,
                changes: {
                  ...edits.changes,
                  series: {
                    ...edits.changes.series,
                    numberOfEpisodes:
                      n === null ? missing : editorialField(n, source),
                  },
                },
              })
            }
          />
          <Field label="Last aired">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={fieldValue(title.metadata.lastAirDate) ?? ""}
                onChange={(e) =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      series: {
                        ...edits.changes.series,
                        lastAirDate: e.target.value
                          ? editorialField(e.target.value, source)
                          : missing,
                      },
                    },
                  })
                }
              />
            )}
          </Field>
        </div>
      ) : null}
      {"game" in candidate && (
        <>
          <Group title="Completion time (minutes)">
            <div className="grid gap-4 sm:grid-cols-3">
              {(
                [
                  "mainStoryMinutes",
                  "mainPlusExtraMinutes",
                  "completionistMinutes",
                ] as const
              ).map((key) => {
                const current = fieldValue(candidate.game.completionTime);
                return (
                  <NumberField
                    key={key}
                    label={
                      key === "mainStoryMinutes"
                        ? "Main story"
                        : key === "mainPlusExtraMinutes"
                          ? "Main + extras"
                          : "Completionist"
                    }
                    min={1}
                    value={current ? fieldValue(current[key]) : null}
                    onChange={(n) => {
                      const time = current ?? {
                        rushedSeconds: missing,
                        normalSeconds: missing,
                        completionistSeconds: missing,
                        sampleCount: missing,
                        mainStoryMinutes: missing,
                        mainPlusExtraMinutes: missing,
                        completionistMinutes: missing,
                        provenance: source,
                      };
                      onChange({
                        ...edits,
                        changes: {
                          ...edits.changes,
                          game: {
                            ...edits.changes.game,
                            completionTime: editorialField(
                              {
                                ...time,
                                [key]:
                                  n === null
                                    ? missing
                                    : editorialField(n, source),
                              },
                              source,
                            ),
                          },
                        },
                      });
                    }}
                  />
                );
              })}
            </div>
          </Group>
          <Group title="PC system requirements">
            <p className="text-xs text-foreground-secondary">
              Steam storefront version:{" "}
              {steam?.name.state === "known" ? `${steam.name.value} · ` : ""}
              {(document.gameSupplement?.identity.id ??
                ("game" in candidate
                  ? values(candidate.game.confirmedSteamIdentities)
                      .map((identity) => identity.id)
                      .join(", ")
                  : "")) ||
                "No confirmed mapping"}
            </p>
            {referenceRows.length > 0 && (
              <details className="text-xs text-foreground-secondary">
                <summary className="cursor-pointer">
                  View requirements for this Steam app
                </summary>
                <p className="mt-2">
                  These specifications apply to this storefront version and the
                  listed operating systems. Rows with uncertain edition or
                  platform matches require manual review.
                </p>
                {referenceRows.map((row) => (
                  <div className="mt-2" key={`${row.platform}:${row.tier}`}>
                    <p className="font-medium">
                      {row.platform} · {row.tier}
                    </p>
                    <p className="whitespace-pre-wrap">{row.rawText}</p>
                  </div>
                ))}
              </details>
            )}
            {requirements.map((row, index) => {
              const update = (patch: Partial<typeof row>) =>
                setRequirements(
                  requirements.map((r, i) =>
                    i === index ? { ...r, ...patch } : r,
                  ),
                );
              return (
                <details
                  className="border-b border-border-subtle py-3"
                  key={index}
                  open={requirements.length === 1}
                >
                  <summary className="cursor-pointer text-sm font-medium">
                    {row.platform} · {row.tier}
                  </summary>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <SelectField
                      label="Platform"
                      value={row.platform}
                      options={["WINDOWS", "MACOS", "LINUX"] as const}
                      onChange={(platform) => update({ platform })}
                    />
                    <SelectField
                      label="Tier"
                      value={row.tier}
                      options={["MINIMUM", "RECOMMENDED"] as const}
                      onChange={(tier) => update({ tier })}
                    />
                    {(["os", "cpu", "gpu", "directX"] as const).map((key) => (
                      <TextField
                        label={
                          key === "os"
                            ? "Operating system"
                            : key === "cpu"
                              ? "CPU"
                              : key === "gpu"
                                ? "GPU"
                                : "DirectX"
                        }
                        key={key}
                        value={row[key] ?? ""}
                        onChange={(value) => update({ [key]: value || null })}
                      />
                    ))}
                    <NumberField
                      label="RAM (MB)"
                      min={1}
                      value={row.ramMb}
                      onChange={(ramMb) => update({ ramMb })}
                    />
                    <NumberField
                      label="Storage (MB)"
                      min={1}
                      value={row.storageMb}
                      onChange={(storageMb) => update({ storageMb })}
                    />
                  </div>
                  <div className="mt-4 space-y-4">
                    <TextField
                      label="Additional notes"
                      multiline
                      maxLength={65536}
                      value={row.additionalNotes ?? ""}
                      onChange={(additionalNotes) =>
                        update({ additionalNotes: additionalNotes || null })
                      }
                    />
                    <TextField
                      label="Requirements text"
                      multiline
                      maxLength={65536}
                      value={row.rawText}
                      onChange={(rawText) => update({ rawText })}
                    />
                    <TextField
                      label="Source"
                      value={row.source}
                      maxLength={200}
                      onChange={(source) => update({ source })}
                    />
                  </div>
                  <Button
                    className="mt-3"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setRequirements(
                        requirements.filter((_, i) => i !== index),
                      )
                    }
                  >
                    Remove Requirement Tier
                  </Button>
                </details>
              );
            })}
            <Button
              variant="secondary"
              disabled={requirements.length >= 6}
              onClick={() => {
                const available = (["WINDOWS", "MACOS", "LINUX"] as const)
                  .flatMap((platform) =>
                    (["MINIMUM", "RECOMMENDED"] as const).map((tier) => ({
                      platform,
                      tier,
                    })),
                  )
                  .find(
                    (pair) =>
                      !requirements.some(
                        (row) =>
                          row.platform === pair.platform &&
                          row.tier === pair.tier,
                      ),
                  );
                if (available)
                  setRequirements([
                    ...requirements,
                    {
                      ...available,
                      os: null,
                      cpu: null,
                      gpu: null,
                      ramMb: null,
                      storageMb: null,
                      directX: null,
                      additionalNotes: null,
                      rawText: "",
                      source: "EDITORIAL",
                    },
                  ]);
              }}
            >
              Add requirements
            </Button>
            {!requirements.length && (
              <p className="text-sm text-foreground-muted">
                No requirements available.
              </p>
            )}
          </Group>
        </>
      )}
    </div>
  );
}
