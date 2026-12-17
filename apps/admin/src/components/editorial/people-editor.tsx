"use client";
import { useEffect, useRef, useState } from "react";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import {
  editorialField,
  editPersonBiography,
  editorialMediaOptions,
  optionalEditorialArtwork,
  toggleOptionalEditorialArtwork,
  values,
  editorialPersonPortrait,
} from "@townhawll/content/editorial";
import { PreviewImage } from "../content-import/preview-image";
import { FeaturedContributorsEditor } from "./featured-contributors-editor";
import { PersonDetailsFields } from "./person-details-fields";
import {
  TextField,
  NumberField,
  SelectField,
  fieldValue,
  EditorButton as Button,
  type SectionProps,
} from "./fields";

export function PeopleEditor({
  document,
  candidate,
  edits,
  onChange,
  onLoadPerson,
  onPrepareBiographies,
  biographiesPreparing = false,
  contributorRequestsDisabled = false,
  savingBiography,
  onAddFeatured,
  onReviewBiography,
}: SectionProps) {
  const [filter, setFilter] = useState(""),
    [limit, setLimit] = useState(12),
    [portraitLimit, setPortraitLimit] = useState(4),
    [selected, setSelected] = useState<string | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected && window.matchMedia("(max-width: 1279px)").matches)
      detailHeading.current?.focus();
  }, [selected]);
  const options = editorialMediaOptions(document.source);
  const portraitChoices = optionalEditorialArtwork(document.source, edits);
  const people = candidate.people.filter((p) =>
    p.name.toLowerCase().includes(filter.toLowerCase()),
  );
  const person = candidate.people.find(
    (p) => providerIdentityKey(p.identity) === selected,
  );
  const credits = values(candidate.credits);
  function status(key: string) {
    const info = document.personDetails?.find(
      (row) => providerIdentityKey(row.person.identity) === key,
    );
    return info?.existingPersonId
      ? "In catalogue"
      : info
        ? "New person"
        : "Not checked";
  }
  const images = person
    ? options.filter(
        (o) =>
          o.image.owner.kind === "PERSON" &&
          providerIdentityKey(o.image.owner.identity) === selected &&
          o.eligible,
      )
    : [];
  return (
    <div className="space-y-4">
      <FeaturedContributorsEditor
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
      />
      <div className="max-w-sm">
        <TextField
          label="Find cast or crew"
          hideLabel
          placeholder="Find cast or crew…"
          value={filter}
          onChange={(value) => {
            setFilter(value);
            setLimit(12);
          }}
        />
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,1fr)]">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1">
          {people.slice(0, limit).map((row) => {
            const key = providerIdentityKey(row.identity),
              roles = credits.filter(
                (c) => providerIdentityKey(c.personIdentity) === key,
              );
            const image = editorialPersonPortrait(row, edits.selectedMedia);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={selected === key}
                className={`flex min-w-0 cursor-pointer items-center gap-3 rounded-md border p-2 text-left focus-visible:outline-2 focus-visible:outline-accent ${selected === key ? "border-accent bg-surface-2" : "border-border-subtle hover:bg-surface-1"}`}
                onClick={() => {
                  setSelected(key);
                  setPortraitLimit(4);
                  if (
                    row.detailStatus !== "AVAILABLE" &&
                    onLoadPerson &&
                    !contributorRequestsDisabled
                  )
                    void onLoadPerson(row.identity);
                }}
              >
                <PreviewImage
                  className="h-16 w-11"
                  src={image ? providerPreviewImageUrl(image) : null}
                  title={row.name}
                />
                <span className="min-w-0 space-y-1">
                  <span className="block truncate text-[13px] font-medium">
                    {row.name}
                  </span>
                  <span className="line-clamp-2 block text-xs text-foreground-secondary">
                    {roles
                      .map(
                        (c) => c.characterName ?? c.job ?? c.type.toLowerCase(),
                      )
                      .join(" · ") || "Person reference"}
                  </span>
                  <span className="block text-[11px] text-foreground-muted">
                    {status(key)}
                  </span>
                </span>
              </button>
            );
          })}
          {!people.length && (
            <p className="text-xs text-foreground-muted">
              No cast or crew supplied.
            </p>
          )}
          {people.length > limit && (
            <Button variant="secondary" onClick={() => setLimit(limit + 12)}>
              Show more people
            </Button>
          )}
        </div>
        {person ? (
          <section
            className="order-first min-w-0 space-y-4 rounded-md border border-border-subtle p-4 xl:order-none"
            aria-label={`Details for ${person.name}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  ref={detailHeading}
                  tabIndex={-1}
                  className="font-medium focus:outline-none"
                >
                  {person.name}
                </h3>
                <p className="mt-1 text-xs text-foreground-muted">
                  {status(selected!)}
                </p>
              </div>
              <Button variant="ghost" onClick={() => setSelected(null)}>
                Close
              </Button>
            </div>
            {person.detailStatus !== "AVAILABLE" && (
              <div className="space-y-2">
                <p className="text-xs text-foreground-muted">
                  Some person details have not been retrieved yet.
                </p>
                <Button
                  variant="secondary"
                  disabled={contributorRequestsDisabled}
                  onClick={() => void onLoadPerson?.(person.identity)}
                >
                  Load person details
                </Button>
              </div>
            )}
            {candidate.title.type !== "GAME" && (
              <div className="flex flex-wrap gap-2">
                {(["cast", "crew"] as const).map((kind) => {
                  const field =
                    kind === "cast" ? "featuredCast" : "featuredCrew";
                  if (
                    !credits.some(
                      (credit) =>
                        (credit.type === "CAST") === (kind === "cast") &&
                        providerIdentityKey(credit.personIdentity) === selected,
                    )
                  )
                    return null;
                  const included = edits[field]?.some(
                    (identity) => providerIdentityKey(identity) === selected,
                  );
                  return (
                    <Button
                      key={kind}
                      variant="secondary"
                      disabled={included}
                      onClick={() => {
                        const next = {
                          ...edits,
                          [field]: [...(edits[field] ?? []), person.identity],
                        };
                        if (onAddFeatured) onAddFeatured(next, person.identity);
                        else onChange(next);
                      }}
                    >
                      {included
                        ? `In featured ${kind}`
                        : `Add to featured ${kind}`}
                    </Button>
                  );
                })}
              </div>
            )}
            <PersonDetailsFields
              person={person}
              edits={edits}
              onChange={onChange}
              includeDeathDate
            />
            <TextField
              label="Biography"
              multiline
              maxLength={100000}
              value={fieldValue(person.biography) ?? ""}
              onChange={(value) =>
                onChange(editPersonBiography(edits, person, value))
              }
            />
            {!!images.length && (
              <div className="space-y-2">
                <h4 className="text-xs text-foreground-secondary">Portrait</h4>
                <p className="text-xs text-foreground-muted">
                  The default portrait is processed for featured contributors.
                  Choose another image or click the selected image to exclude
                  it.
                </p>
                <div className="flex flex-wrap gap-2">
                  {images.slice(0, portraitLimit).map((option) => {
                    const active = portraitChoices.some(
                      (s) => s.key === option.key,
                    );
                    return (
                      <button
                        type="button"
                        key={option.key}
                        aria-label={`Select portrait for ${person.name}`}
                        aria-pressed={active}
                        className={`w-16 cursor-pointer rounded-md border p-1 focus-visible:outline-2 focus-visible:outline-accent ${active ? "border-accent" : "border-border-subtle"}`}
                        onClick={() =>
                          onChange(
                            toggleOptionalEditorialArtwork(
                              edits,
                              option,
                              options,
                              active,
                            ),
                          )
                        }
                      >
                        <PreviewImage
                          src={providerPreviewImageUrl(option.image)}
                          title={person.name}
                        />
                        <span className="block pt-1 text-[10px]">
                          {active ? "Selected" : "Use photo"}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {images.length > portraitLimit && (
                  <Button
                    variant="ghost"
                    onClick={() => setPortraitLimit(portraitLimit + 8)}
                  >
                    More portraits
                  </Button>
                )}
              </div>
            )}
            <div className="space-y-3 border-t border-border-subtle pt-3">
              <h4 className="text-xs text-foreground-secondary">Credits</h4>
              {credits
                .map((credit, index) => ({ credit, index }))
                .filter(
                  ({ credit }) =>
                    providerIdentityKey(credit.personIdentity) === selected,
                )
                .map(({ credit, index }) => {
                  const patch = (change: Partial<typeof credit>) =>
                    onChange({
                      ...edits,
                      changes: {
                        ...edits.changes,
                        credits: editorialField(
                          credits.map((c, i) =>
                            i === index ? { ...c, ...change } : c,
                          ),
                          person.provenance,
                        ),
                      },
                    });
                  return (
                    <div
                      key={index}
                      className="space-y-3 border-b border-border-subtle pb-3"
                    >
                      <div className="grid grid-cols-2 gap-3">
                        <SelectField
                          label="Role"
                          value={credit.type}
                          options={["CAST", "CREW", "CREATOR"] as const}
                          onChange={(type) => patch({ type })}
                        />
                        <TextField
                          label="Character"
                          value={credit.characterName ?? ""}
                          onChange={(characterName) =>
                            patch({ characterName: characterName || null })
                          }
                        />
                        <TextField
                          label="Job"
                          value={credit.job ?? ""}
                          onChange={(job) => patch({ job: job || null })}
                        />
                        <TextField
                          label="Department"
                          value={credit.department ?? ""}
                          onChange={(department) =>
                            patch({ department: department || null })
                          }
                        />
                        <NumberField
                          label="Order"
                          value={credit.displayOrder}
                          onChange={(displayOrder) => patch({ displayOrder })}
                        />
                      </div>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          onChange({
                            ...edits,
                            changes: {
                              ...edits.changes,
                              credits: editorialField(
                                credits.filter((_, i) => i !== index),
                                person.provenance,
                              ),
                            },
                          })
                        }
                      >
                        Remove credit
                      </Button>
                    </div>
                  );
                })}
              <Button
                variant="secondary"
                onClick={() =>
                  onChange({
                    ...edits,
                    changes: {
                      ...edits.changes,
                      credits: editorialField(
                        [
                          ...credits,
                          {
                            personIdentity: person.identity,
                            type: "CREW",
                            characterName: null,
                            job: null,
                            department: null,
                            displayOrder: null,
                            providerCreditId: null,
                            episodeCount: null,
                            provenance: person.provenance,
                          },
                        ],
                        person.provenance,
                      ),
                    },
                  })
                }
              >
                Add credit
              </Button>
            </div>
          </section>
        ) : (
          <p className="py-4 text-xs text-foreground-muted">
            Select a person to review their biography, portrait and credits.
          </p>
        )}
      </div>
    </div>
  );
}
