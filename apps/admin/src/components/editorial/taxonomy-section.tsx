"use client";
import {
  COUNTRY_OPTIONS,
  countryName,
} from "@townhawll/integrations/normalization";
import { useId, useState } from "react";
import { Checkbox } from "@townhawll/ui";
import { editorialField, missing, values } from "@townhawll/content/editorial";
import {
  TextField,
  EditorButton as Button,
  SelectField,
  SectionHeading,
  Group,
  type SectionProps,
} from "./fields";

export function TaxonomySection({
  document,
  candidate,
  edits,
  onChange,
}: SectionProps) {
  const source = document.source.title.mappings[0]!,
    title = candidate.title,
    id = useId();
  const [cert, setCert] = useState(""),
    [system, setSystem] = useState(""),
    [country, setCountry] = useState("");
  const setTitle = (patch: NonNullable<typeof edits.changes.title>) =>
    onChange({
      ...edits,
      changes: {
        ...edits.changes,
        title: { ...edits.changes.title, ...patch },
      },
    });
  return (
    <div className="space-y-6">
      <SectionHeading title="Classification" />
      {(["genres", "keywords"] as const).map((key) => (
        <Group title={key === "genres" ? "Genres" : "Keywords"} key={key}>
          <div className="flex flex-wrap gap-2">
            {values(document.source[key]).map((item, index) => {
              const active = values(candidate[key]).some(
                (value) =>
                  value.identity.id === item.identity.id &&
                  value.identity.provider === item.identity.provider,
              );
              return (
                <label
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-border-subtle bg-surface-1 px-2 py-1.5 text-xs hover:border-border-strong"
                  htmlFor={`${id}-${key}-${index}`}
                  key={`${item.identity.provider}-${item.identity.id}`}
                >
                  <Checkbox
                    className="size-3.5 rounded-sm data-[state=checked]:border-border-strong data-[state=checked]:bg-surface-3"
                    id={`${id}-${key}-${index}`}
                    checked={active}
                    onCheckedChange={() => {
                      const selected = values(candidate[key]);
                      onChange({
                        ...edits,
                        changes: {
                          ...edits.changes,
                          [key]: editorialField(
                            active
                              ? selected.filter(
                                  (value) =>
                                    value.identity.id !== item.identity.id,
                                )
                              : [...selected, item],
                            source,
                          ),
                        },
                      });
                    }}
                  />
                  {item.name}
                </label>
              );
            })}
            {!values(document.source[key]).length && (
              <p className="text-sm text-foreground-muted">
                No suggestions available.
              </p>
            )}
          </div>
        </Group>
      ))}
      {title.type === "GAME" && (
        <Group title="Game classification">
          <div className="max-w-xs">
            <SelectField
              label="Game category"
              value={title.metadata.gameType}
              options={
                [
                  "MAIN_GAME",
                  "DLC",
                  "EXPANSION",
                  "STANDALONE_EXPANSION",
                  "REMAKE",
                  "REMASTER",
                  "EDITION",
                  "BUNDLE",
                  "OTHER",
                ] as const
              }
              onChange={(gameType) =>
                onChange({
                  ...edits,
                  changes: {
                    ...edits.changes,
                    gameMetadata: { ...edits.changes.gameMetadata, gameType },
                  },
                })
              }
            />
          </div>
          <div className="flex flex-wrap gap-4">
            {(
              [
                "SINGLE_PLAYER",
                "MULTIPLAYER",
                "CO_OP",
                "MMO",
                "SPLIT_SCREEN",
              ] as const
            ).map((mode) => {
              const modes = values(title.metadata.modes);
              return (
                <label className="flex items-center gap-2 text-sm" key={mode}>
                  <Checkbox
                    checked={modes.includes(mode)}
                    onCheckedChange={() =>
                      onChange({
                        ...edits,
                        changes: {
                          ...edits.changes,
                          gameMetadata: {
                            ...edits.changes.gameMetadata,
                            modes: editorialField(
                              modes.includes(mode)
                                ? modes.filter((item) => item !== mode)
                                : [...modes, mode],
                              source,
                            ),
                          },
                        },
                      })
                    }
                  />
                  {mode.replaceAll("_", " ")}
                </label>
              );
            })}
          </div>
          {"game" in candidate && (
            <div className="flex flex-wrap gap-4">
              {values(
                document.source.title.type === "GAME" &&
                  "game" in document.source
                  ? document.source.game.themes
                  : missing,
              ).map((theme) => {
                const selected = values(candidate.game.themes),
                  active = selected.some(
                    (row) => row.identity.id === theme.identity.id,
                  );
                return (
                  <label
                    className="flex items-center gap-2 text-sm"
                    key={theme.identity.id}
                  >
                    <Checkbox
                      checked={active}
                      onCheckedChange={() =>
                        onChange({
                          ...edits,
                          changes: {
                            ...edits.changes,
                            game: {
                              ...edits.changes.game,
                              themes: editorialField(
                                active
                                  ? selected.filter(
                                      (row) =>
                                        row.identity.id !== theme.identity.id,
                                    )
                                  : [...selected, theme],
                                source,
                              ),
                            },
                          },
                        })
                      }
                    />
                    {theme.name}
                  </label>
                );
              })}
            </div>
          )}
        </Group>
      )}
      <Group title="Age certifications">
        <p className="text-[13px]">
          TownHawll age group{" "}
          <span className="ml-2 font-medium">
            {title.ageRating?.state === "known"
              ? title.ageRating.value.normalizedAgeRating
              : "Unknown"}
          </span>
        </p>
        <details>
          <summary className="text-xs text-foreground-secondary">
            Add certification
          </summary>
          <div className="pt-3">
            <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_6rem_auto]">
              <TextField
                label="Certification"
                value={cert}
                maxLength={30}
                onChange={setCert}
              />
              <TextField
                label="Rating system"
                value={system}
                maxLength={50}
                onChange={setSystem}
              />
              <SelectField
                label="Country"
                value={country}
                options={["", ...COUNTRY_OPTIONS.map((entry) => entry.code)]}
                optionLabel={(code) => (code ? countryName(code) : "Unknown")}
                onChange={setCountry}
              />
              <Button
                disabled={
                  !cert.trim() ||
                  !system.trim() ||
                  !!(country && !/^[A-Z]{2}$/.test(country))
                }
                variant="secondary"
                onClick={() => {
                  setTitle({
                    certifications: editorialField(
                      [
                        ...values(title.certifications),
                        {
                          certification: cert,
                          system,
                          country: country || null,
                          provenance: source,
                          note: "Editorial correction",
                        },
                      ],
                      source,
                    ),
                  });
                  setCert("");
                }}
              >
                Add rating
              </Button>
            </div>
          </div>
        </details>
        <details className="text-sm">
          <summary className="cursor-pointer">
            Regional ratings ({values(title.certifications).length})
          </summary>
          <ul className="mt-3 space-y-2">
            {values(title.certifications).map((item, index) => (
              <li
                className="flex items-center justify-between gap-3 border-b border-border-subtle py-2"
                key={index}
              >
                <span>
                  {item.country ? countryName(item.country) : "Region unknown"}{" "}
                  · {item.system ?? "System unspecified"} ·{" "}
                  {item.certification || "No classification supplied"}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setTitle({
                      certifications: editorialField(
                        values(title.certifications).filter(
                          (_, i) => i !== index,
                        ),
                        source,
                      ),
                    })
                  }
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </details>
      </Group>
    </div>
  );
}
