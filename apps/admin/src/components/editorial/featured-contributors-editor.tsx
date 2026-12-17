"use client";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import {
  availableFeaturedCrew,
  recommendFeaturedCrew,
  availableFeaturedCast,
  recommendFeaturedCast,
  biographyNeedsPreparation,
} from "@townhawll/content/editorial";
import {
  EditorButton as Button,
  fieldValue,
  type SectionProps,
} from "./fields";
import { ContributorPortrait } from "./contributor-portrait";
import { ContributorBiographyEditor } from "./contributor-biography-editor";
import { PersonDetailsFields } from "./person-details-fields";

const birthDateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export function FeaturedContributorsEditor(props: SectionProps) {
  if (props.candidate.title.type === "GAME") return null;
  return (
    <div className="space-y-4">
      {props.onPrepareBiographies &&
        [
          ...(props.edits.featuredCast ?? []),
          ...(props.edits.featuredCrew ?? []),
        ].some((identity) =>
          biographyNeedsPreparation(props.document, identity),
        ) && (
          <div className="flex justify-end">
            <Button
              variant="secondary"
              disabled={props.contributorRequestsDisabled}
              onClick={() => void props.onPrepareBiographies?.()}
            >
              Update generated biographies
            </Button>
          </div>
        )}
      <FeaturedContributorSelection {...props} kind="cast" />
      <FeaturedContributorSelection {...props} kind="crew" />
    </div>
  );
}

function FeaturedContributorSelection({
  document,
  candidate,
  edits,
  onChange,
  onReviewBiography,
  biographiesPreparing = false,
  savingBiography,
  onAddFeatured,
  kind,
}: SectionProps & { kind: "cast" | "crew" }) {
  if (candidate.title.type === "GAME") return null;
  const field = kind === "cast" ? "featuredCast" : "featuredCrew",
    selection = edits[field] ?? [],
    members =
      kind === "cast"
        ? availableFeaturedCast(candidate)
        : availableFeaturedCrew(candidate),
    { recommendations, warnings } =
      kind === "cast"
        ? recommendFeaturedCast(document.source)
        : recommendFeaturedCrew(document.source),
    alternatives = recommendations.filter(
      (row) =>
        members.some(
          (member) =>
            providerIdentityKey(member.person.identity) ===
            providerIdentityKey(row.person.identity),
        ) &&
        !selection.some(
          (identity) =>
            providerIdentityKey(identity) ===
            providerIdentityKey(row.person.identity),
        ),
    );
  function move(index: number, offset: number) {
    const next = [...selection],
      target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange({ ...edits, [field]: next });
  }
  return (
    <section
      aria-label={`Featured ${kind}`}
      className="space-y-2 border-b border-border-subtle pb-4"
    >
      <div className="flex items-baseline gap-2">
        <h3 className="text-[13px] font-medium">Featured {kind}</h3>
        <span className="text-xs text-foreground-muted">
          {selection.length}
        </span>
      </div>
      <p className="text-xs text-foreground-muted">
        Choose and order the {kind} to highlight. Full credits remain below.
      </p>
      {!selection.length && (
        <p className="text-xs text-foreground-muted">
          No featured {kind} selected.
        </p>
      )}
      <ol className="space-y-1">
        {selection.map((identity, index) => {
          const key = providerIdentityKey(identity),
            member = members.find(
              (row) => providerIdentityKey(row.person.identity) === key,
            ),
            person =
              member?.person ??
              candidate.people.find(
                (person) => providerIdentityKey(person.identity) === key,
              ),
            name = person?.name ?? key,
            birthday = person && fieldValue(person.birthday),
            birthplace = person && fieldValue(person.placeOfBirth);
          return (
            <li
              key={key}
              className="flex items-start gap-3 rounded-md border border-border-subtle p-2.5 sm:gap-4 sm:p-3"
            >
              <ContributorPortrait
                featured
                person={person}
                selectedMedia={edits.selectedMedia}
                name={name}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium">
                      <span className="mr-2 text-xs text-foreground-muted">
                        {index + 1}
                      </span>
                      {name}
                    </p>
                    <p className="text-xs text-foreground-muted">
                      {member
                        ? [
                            ...new Set(
                              member.credits.map(
                                (credit) =>
                                  (kind === "cast"
                                    ? credit.characterName
                                    : credit.job) ?? credit.type.toLowerCase(),
                              ),
                            ),
                          ].join(" · ")
                        : "Credit removed. Remove this selection before saving."}
                    </p>
                  </div>
                  <div className="flex shrink-0">
                    <Button
                      variant="ghost"
                      aria-label={`Move ${name} up in featured ${kind}`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      aria-label={`Move ${name} down in featured ${kind}`}
                      disabled={index === selection.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      aria-label={`Remove ${name} from featured ${kind}`}
                      onClick={() =>
                        onChange({
                          ...edits,
                          [field]: selection.filter((_, i) => i !== index),
                        })
                      }
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                </div>
                {(birthday || birthplace) && (
                  <dl className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {birthday && (
                      <div className="flex gap-1">
                        <dt className="text-foreground-muted">Born</dt>
                        <dd>
                          <time dateTime={birthday}>
                            {birthDateFormat.format(new Date(birthday))}
                          </time>
                        </dd>
                      </div>
                    )}
                    {birthplace && (
                      <div className="flex gap-1">
                        <dt className="text-foreground-muted">Birthplace</dt>
                        <dd>{birthplace}</dd>
                      </div>
                    )}
                  </dl>
                )}
                {person && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-foreground-secondary">
                      Edit person details
                    </summary>
                    <div className="mt-2 space-y-2">
                      <PersonDetailsFields
                        person={person}
                        edits={edits}
                        onChange={onChange}
                      />
                      {document.personDetails?.some(
                        (row) =>
                          row.existingPersonId &&
                          providerIdentityKey(row.person.identity) === key,
                      ) && (
                        <p className="text-xs text-foreground-muted">
                          Edits to an existing catalogue person stay in this
                          draft.
                        </p>
                      )}
                    </div>
                  </details>
                )}
                {member && (
                  <ContributorBiographyEditor
                    person={member.person}
                    document={document}
                    edits={edits}
                    onChange={onChange}
                    biographiesPreparing={biographiesPreparing}
                    savingBiography={savingBiography}
                    {...(onReviewBiography ? { onReviewBiography } : {})}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {(alternatives.length > 0 || warnings.length > 0) && (
        <details className="text-xs text-foreground-muted">
          <summary className="cursor-pointer">
            Provider-credit recommendations ({alternatives.length} available)
          </summary>
          <div className="mt-2 space-y-2">
            {alternatives.map((row) => (
              <div
                key={providerIdentityKey(row.person.identity)}
                className="flex items-start justify-between gap-3"
              >
                <ContributorPortrait
                  person={
                    members.find(
                      (member) =>
                        providerIdentityKey(member.person.identity) ===
                        providerIdentityKey(row.person.identity),
                    )?.person
                  }
                  selectedMedia={edits.selectedMedia}
                  name={row.person.name}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">
                    {row.person.name}
                  </p>
                  <p className="mt-0.5 leading-5">{row.reason}</p>
                </div>
                <Button
                  variant="ghost"
                  aria-label={`Add ${row.person.name} recommendation to featured ${kind}`}
                  onClick={() => {
                    const next = {
                      ...edits,
                      [field]: [...selection, row.person.identity],
                    };
                    if (onAddFeatured) onAddFeatured(next, row.person.identity);
                    else onChange(next);
                  }}
                >
                  Add
                </Button>
              </div>
            ))}
            {warnings.map((warning) => (
              <p key={warning} className="leading-5">
                {warning}
              </p>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
