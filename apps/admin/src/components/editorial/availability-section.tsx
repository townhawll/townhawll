"use client";
import { WatchAvailabilityEditor } from "./watch-availability-editor";
import { AudioLanguagePicker } from "./audio-language-picker";
import { CountryPicker } from "./country-picker";
import type { WatchProviderOption } from "@townhawll/content/editorial-contracts";
import { editorialField, missing, values } from "@townhawll/content/editorial";
import {
  fieldValue,
  EditorButton as Button,
  SectionHeading,
  Group,
  ReleaseField,
  type SectionProps,
} from "./fields";

export function AvailabilitySection({
  document,
  candidate,
  edits,
  onChange,
  watchProviderOptions = [],
}: SectionProps & { watchProviderOptions?: readonly WatchProviderOption[] }) {
  const title = candidate.title,
    source = document.source.title.mappings[0]!;
  function language(codes: string[]) {
    return codes[0] ? editorialField(codes[0], source) : missing;
  }
  return (
    <div className="space-y-6">
      <SectionHeading title="Languages & availability" />
      {title.type === "GAME" ? (
        <div className="grid max-w-3xl items-start gap-4 sm:grid-cols-2">
          <AudioLanguagePicker
            label="Original audio language"
            codes={
              fieldValue(title.metadata.primaryLanguageCode)
                ? [fieldValue(title.metadata.primaryLanguageCode)!]
                : []
            }
            onChange={(v) =>
              onChange({
                ...edits,
                changes: {
                  ...edits.changes,
                  gameMetadata: {
                    ...edits.changes.gameMetadata,
                    primaryLanguageCode: language(v),
                  },
                },
              })
            }
          />
          <AudioLanguagePicker
            label="Supported audio languages"
            multiple
            codes={
              title.metadata.audioLanguageCodes
                ? values(title.metadata.audioLanguageCodes)
                : []
            }
            onChange={(codes) =>
              onChange({
                ...edits,
                changes: {
                  ...edits.changes,
                  gameMetadata: {
                    ...edits.changes.gameMetadata,
                    audioLanguageCodes: editorialField(codes, source),
                  },
                },
              })
            }
          />
          <p className="text-xs text-foreground-muted sm:col-span-2">
            IGDB supplies audio support, not which language is original or
            dubbed. Set the original language separately when known.
          </p>
        </div>
      ) : (
        <div className="grid max-w-3xl items-start gap-4 sm:grid-cols-2">
          <AudioLanguagePicker
            label="Original audio language"
            codes={
              fieldValue(title.metadata.originalLanguageCode)
                ? [fieldValue(title.metadata.originalLanguageCode)!]
                : []
            }
            onChange={(v) =>
              onChange({
                ...edits,
                changes: {
                  ...edits.changes,
                  ...(title.type === "MOVIE"
                    ? {
                        movie: {
                          ...edits.changes.movie,
                          originalLanguageCode: language(v),
                        },
                      }
                    : {
                        series: {
                          ...edits.changes.series,
                          originalLanguageCode: language(v),
                        },
                      }),
                },
              })
            }
          />
          <AudioLanguagePicker
            label="Dubbed audio languages"
            multiple
            codes={values(title.metadata.dubbedLanguageCodes)}
            onChange={(v) =>
              onChange({
                ...edits,
                changes: {
                  ...edits.changes,
                  ...(title.type === "MOVIE"
                    ? {
                        movie: {
                          ...edits.changes.movie,
                          dubbedLanguageCodes: editorialField(v, source),
                        },
                      }
                    : {
                        series: {
                          ...edits.changes.series,
                          dubbedLanguageCodes: editorialField(v, source),
                        },
                      }),
                },
              })
            }
          />
          <CountryPicker
            label={
              title.type === "MOVIE"
                ? "Production countries"
                : "Origin countries"
            }
            codes={values(
              title.type === "MOVIE"
                ? title.metadata.productionCountryCodes
                : title.metadata.originCountryCodes,
            )}
            onChange={(v) =>
              onChange({
                ...edits,
                changes: {
                  ...edits.changes,
                  ...(title.type === "MOVIE"
                    ? {
                        movie: {
                          ...edits.changes.movie,
                          productionCountryCodes: editorialField(v, source),
                        },
                      }
                    : {
                        series: {
                          ...edits.changes.series,
                          originCountryCodes: editorialField(v, source),
                        },
                      }),
                },
              })
            }
          />
        </div>
      )}
      {"game" in candidate ? (
        <Group title="Platforms & releases">
          {document.gameSupplement?.sourceRelease?.state === "known" && (
            <p className="text-xs text-foreground-muted">
              Steam app {document.gameSupplement.identity.id} storefront
              release: {document.gameSupplement.sourceRelease.value.label}
              {document.gameSupplement.sourceRelease.value.comingSoon
                ? " (coming soon)"
                : ""}
            </p>
          )}
          {title.type === "GAME" &&
            title.metadata.gameType === "STANDALONE_EXPANSION" && (
              <p className="text-xs text-foreground-muted">
                Verify whether IGDB dates refer to the standalone release or the
                original add-on.
              </p>
            )}
          {values(candidate.game.platforms).map((platform, index) => (
            <details
              key={platform.identity.id}
              className="border-b border-border-subtle py-3"
            >
              <summary className="cursor-pointer text-sm font-medium">
                {fieldValue(platform.name) ?? platform.identity.id} ·{" "}
                {platform.identity.provider}:{platform.identity.id}
              </summary>
              <div className="mt-3 space-y-3">
                {platform.releases.map((release, ri) => (
                  <div key={release.providerRecordId} className="space-y-2">
                    <p className="text-xs text-foreground-muted">
                      {release.region ?? "Region unknown"} ·{" "}
                      {release.status ?? "Status unknown"}
                      {release.sourceLabel
                        ? ` · IGDB: ${release.sourceLabel}`
                        : null}
                    </p>
                    <ReleaseField
                      source={release.provenance}
                      field={release.date}
                      onChange={(date) => {
                        const platforms = values(candidate.game.platforms).map(
                          (p, i) =>
                            i === index
                              ? {
                                  ...p,
                                  releases: p.releases.map((r, j) =>
                                    j === ri ? { ...r, date } : r,
                                  ),
                                }
                              : p,
                        );
                        onChange({
                          ...edits,
                          changes: {
                            ...edits.changes,
                            game: {
                              ...edits.changes.game,
                              platforms: editorialField(platforms, source),
                            },
                          },
                        });
                      }}
                    />
                  </div>
                ))}
              </div>
              <Button
                className="mt-3"
                size="sm"
                variant="ghost"
                onClick={() =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      game: {
                        ...edits.changes.game,
                        platforms: editorialField(
                          values(candidate.game.platforms).filter(
                            (_, i) => i !== index,
                          ),
                          source,
                        ),
                      },
                    },
                  })
                }
              >
                Remove Platform
              </Button>
            </details>
          ))}
          {!values(candidate.game.platforms).length && (
            <p className="text-sm text-foreground-muted">
              No supported platform references.
            </p>
          )}
        </Group>
      ) : (
        <WatchAvailabilityEditor
          document={document}
          candidate={candidate}
          edits={edits}
          onChange={onChange}
          watchProviderOptions={watchProviderOptions}
        />
      )}
      <details className="border-t border-border-subtle pt-3 text-xs text-foreground-muted">
        <summary>Source notes</summary>
        <div className="space-y-1 pt-2">
          <p>
            Audio languages can be added, edited or removed without a source
            URL. Interface and subtitle languages are excluded.
          </p>
          {title.type !== "GAME" && (
            <>
              <p>
                Reported spoken languages (not verified dubs):{" "}
                {values(candidate.sourceSpokenLanguageCodes).join(", ") ||
                  "Unknown"}
              </p>
              {!!candidate.sourceSeriesLanguageCodes && (
                <p>
                  TMDB series language listing (audio type unspecified):{" "}
                  {values(candidate.sourceSeriesLanguageCodes).join(", ") ||
                    "Unknown"}
                </p>
              )}
              <p>
                India availability from TMDB / JustWatch. Only supported
                mainstream providers are retained. Unknown availability does not
                mean unavailable.
              </p>
            </>
          )}
        </div>
      </details>
    </div>
  );
}
