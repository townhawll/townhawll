"use client";
import {
  COUNTRY_OPTIONS,
  countryName,
} from "@townhawll/integrations/normalization";
import { useState } from "react";
import { ageRatingBucketSchema } from "@townhawll/integrations/contracts";
import { Checkbox } from "@townhawll/ui";
import { editorialField, values } from "@townhawll/content/editorial";
import {
  TextField,
  EditorButton as Button,
  SelectField,
  SectionHeading,
  Group,
  type SectionProps,
} from "./fields";

import { emptyTaxonomySelection } from "@townhawll/content/taxonomy";
import { TaxonomySelector } from "./taxonomy-selector";
import { GenreProposals } from "./genre-proposals";
import { KeywordProposals } from "./keyword-proposals";

export function TaxonomySection({
  document,
  taxonomy,
  candidate,
  edits,
  onChange,
  enrichment,
  keywordEnrichment,
}: SectionProps) {
  const source = document.source.title.mappings[0]!,
    title = candidate.title;
  const [kind, setKind] = useState<"genres" | "keywords">("genres");
  const anime = edits.changes.title?.isAnime;
  const override = edits.changes.title?.ageRatingOverride;
  const rating =
    title.ageRating?.state === "known" ? title.ageRating.value : null;
  const [choosingOverride, setChoosingOverride] = useState(false);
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
      <div
        className="flex gap-1 border-b border-border-subtle pb-2"
        aria-label="Taxonomy sections"
      >
        {(["genres", "keywords"] as const).map((value) => (
          <Button
            key={value}
            variant={kind === value ? "secondary" : "ghost"}
            aria-pressed={kind === value}
            onClick={() => setKind(value)}
          >
            {value === "genres" ? "Genres" : "Discovery keywords"}
          </Button>
        ))}
      </div>
      {!edits.canonicalTaxonomy &&
        (values(candidate.genres).length > 0 ||
          values(candidate.keywords).length > 0) && (
          <p className="text-xs text-foreground-muted">
            Previous provider selections remain suggestions. Choose final
            TownHawll terms below.
          </p>
        )}
      <TaxonomySelector
        {...(kind === "genres"
          ? {
              aiSuggestions: (
                <GenreProposals
                  edits={edits}
                  {...(taxonomy ? { taxonomy } : {})}
                  {...(enrichment ? { enrichment } : {})}
                />
              ),
            }
          : {
              aiSuggestions: (
                <KeywordProposals
                  edits={edits}
                  {...(taxonomy ? { taxonomy } : {})}
                  {...(keywordEnrichment ? { keywordEnrichment } : {})}
                />
              ),
            })}
        key={kind}
        terms={taxonomy?.terms ?? []}
        kind={kind}
        type={title.type}
        selection={edits.canonicalTaxonomy ?? emptyTaxonomySelection()}
        adminConfirmedAnime={
          anime?.state === "known" &&
          anime.value === true &&
          anime.certainty === "PROVIDED" &&
          anime.evidence.includes("EDITORIAL_EDIT")
        }
        references={
          kind === "genres"
            ? values(document.source.genres)
            : [
                ...values(document.source.keywords),
                ...("game" in document.source
                  ? values(document.source.game.themes)
                  : []),
              ]
        }
        onChange={(canonicalTaxonomy) =>
          onChange({ ...edits, canonicalTaxonomy })
        }
      />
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
          {"game" in document.source &&
            !edits.changes.gameMetadata?.modes &&
            values(document.source.game.sourceGameModes).some(({ name }) =>
              /\bsplit[- ]?screen\b/iu.test(name ?? "")
                ? !values(title.metadata.modes).includes("SPLIT_SCREEN")
                : /\b(?:mmo|massively multiplayer online)\b/iu.test(
                    name ?? "",
                  ) && !values(title.metadata.modes).includes("MMO"),
            ) && (
              <p className="text-xs text-foreground-muted">
                Confirm split-screen or MMO support for this edition before
                selecting it.
              </p>
            )}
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
        </Group>
      )}
      <Group title="Age certifications">
        <p className="text-[13px]">
          TownHawll age group{" "}
          <span className="ml-2 font-medium">
            {rating?.normalizedAgeRating ?? "Unknown"}
          </span>
          <span className="ml-2 text-foreground-muted">
            {override ? "Manual" : "Automatic"}
          </span>
        </p>
        {rating?.effectiveCertification && (
          <p className="text-xs text-foreground-secondary">
            {[
              rating.effectiveCertification,
              rating.effectiveCertificationSystem,
              rating.effectiveCertificationCountry &&
                countryName(rating.effectiveCertificationCountry),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {rating?.reviewRecommended && (
          <p className="text-xs text-foreground-muted">
            Review this rating. No preferred market or authority supplied a
            supported certificate.
          </p>
        )}
        {override || choosingOverride ? (
          <div className="space-y-3">
            <SelectField
              label="Age rating override"
              value={override?.bucket ?? ""}
              options={["", ...ageRatingBucketSchema.options]}
              optionLabel={(value) => value || "Select age rating"}
              onChange={(bucket) => {
                if (bucket) {
                  setChoosingOverride(false);
                  setTitle({ ageRatingOverride: { ...override, bucket } });
                }
              }}
            />
            {override && (
              <details>
                <summary className="cursor-pointer text-xs text-foreground-secondary">
                  Optional certification and supporting details
                </summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <TextField
                    label="Effective certification"
                    value={override.certification ?? ""}
                    maxLength={30}
                    onChange={(certification) =>
                      setTitle({
                        ageRatingOverride: { ...override, certification },
                      })
                    }
                  />
                  <TextField
                    label="Effective rating system"
                    value={override.system ?? ""}
                    maxLength={50}
                    onChange={(system) =>
                      setTitle({ ageRatingOverride: { ...override, system } })
                    }
                  />
                  <SelectField
                    label="Effective certification country"
                    value={override.country ?? ""}
                    options={[
                      "",
                      ...COUNTRY_OPTIONS.map((entry) => entry.code),
                    ]}
                    optionLabel={(code) =>
                      code ? countryName(code) : "Unknown"
                    }
                    onChange={(country) =>
                      setTitle({
                        ageRatingOverride: {
                          ...override,
                          country: country || undefined,
                        },
                      })
                    }
                  />
                  <TextField
                    label="Override reason"
                    value={override.reason ?? ""}
                    maxLength={1000}
                    onChange={(reason) =>
                      setTitle({ ageRatingOverride: { ...override, reason } })
                    }
                  />
                  <TextField
                    label="Supporting evidence"
                    value={override.evidence ?? ""}
                    maxLength={2000}
                    onChange={(evidence) =>
                      setTitle({ ageRatingOverride: { ...override, evidence } })
                    }
                  />
                </div>
              </details>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setChoosingOverride(false);
                if (override) {
                  const { ageRatingOverride: _override, ...titleChanges } =
                    edits.changes.title ?? {};
                  onChange({
                    ...edits,
                    changes: { ...edits.changes, title: titleChanges },
                  });
                }
              }}
            >
              Use automatic rating
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setChoosingOverride(true)}
          >
            Override age rating
          </Button>
        )}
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
