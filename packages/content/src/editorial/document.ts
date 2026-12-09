import {
  canonicalTaxonomySchema,
  emptyTaxonomySelection,
  providerTaxonomyMatches,
  type TaxonomySnapshot,
} from "../taxonomy/index.ts";
import { BIOGRAPHY_RULES_VERSION } from "./biography-contracts.ts";
import type {
  CandidateField,
  MediaCandidate,
  TitleCandidate,
  Provenance,
  VideoCandidate,
} from "@townhawll/integrations/contracts";
import {
  mediaCandidateKey,
  videoCandidateKey,
  isSupportedMediaSource,
  assessedTitleLogoKeys,
} from "@townhawll/integrations/selection";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import {
  comparisonKey,
  selectAgeRating,
  supportedProviderGameModes,
} from "@townhawll/integrations/normalization";
import {
  editorialSeasonPromotion,
  eligibleEditorialProviderVideos,
  editorialProviderVideos,
  hasMultipleSeasons,
  indiaWatchProviders,
} from "./policy.ts";
import { originalReleaseYear, titleSlug } from "../title-slugs.ts";
import { watchUrlError } from "../watch-availability.ts";
import {
  availableFeaturedCrew,
  recommendFeaturedCrew,
  availableFeaturedCast,
  recommendFeaturedCast,
  selectedFeaturedCast,
  selectedFeaturedCrew,
} from "./contributors.ts";
export {
  availableFeaturedCrew,
  recommendFeaturedCrew,
  selectedFeaturedCrew,
  availableFeaturedCast,
  recommendFeaturedCast,
  selectedFeaturedCast,
} from "./contributors.ts";
export { watchUrlError } from "../watch-availability.ts";
export {
  editorialSeasonPromotion,
  hasMultipleSeasons,
  indiaWatchProviders,
  parseEditorialVideoUrl,
  editorialProviderVideos,
} from "./policy.ts";
import type { EditorialCandidateHandoff } from "../discovery-contracts.ts";
import {
  editorialDocumentSchema,
  editorialEditsSchema,
  EditorialDraftError,
  type EditorialDocument,
  type EditorialChanges,
  type EditorialEdits,
  type EditorialCandidate,
} from "./contracts.ts";

export const missing = { state: "missing", reason: "NOT_PROVIDED" } as const;
/** Wizard progress is not a change to the editorial content or AI review evidence. */
export function editorialContentChanged(
  before: EditorialEdits,
  after: EditorialEdits,
  { ignoreFranchiseDismissals = false } = {},
) {
  const content = (edits: EditorialEdits) =>
    JSON.stringify({
      ...edits,
      visitedSteps: undefined,
      completedSteps: undefined,
      ...(ignoreFranchiseDismissals && { dismissedFranchiseLeads: undefined }),
    });
  return content(before) !== content(after);
}
/** Refresh server-resolved people without overwriting an editor's explicit corrections. */
export function withEditorialPerson(
  document: EditorialDocument,
  resolved: NonNullable<EditorialDocument["personDetails"]>[number],
): EditorialDocument {
  const key = providerIdentityKey(resolved.person.identity);
  const old =
    document.personDetails?.find(
      (entry) => providerIdentityKey(entry.person.identity) === key,
    )?.person ??
    document.source.people.find(
      (person) => providerIdentityKey(person.identity) === key,
    );
  if (!old) throw new EditorialDraftError("INVALID_INPUT");
  const people = document.edits.changes.people?.map((correction) => {
    if (providerIdentityKey(correction.identity) !== key) return correction;
    const merged = { ...resolved.person };
    for (const field of [
      "name",
      "originalName",
      "biography",
      "birthday",
      "deathday",
      "placeOfBirth",
    ] as const) {
      if (
        // Keep an explicitly empty editable biography empty during later enrichment.
        (field === "biography" &&
          document.edits.clearedBiographies?.some(
            (identity) => providerIdentityKey(identity) === key,
          )) ||
        (JSON.stringify(correction[field]) !== JSON.stringify(old[field]) &&
          !(
            field === "biography" &&
            correction.biography.state === "known" &&
            old.biography.state === "known" &&
            correction.biography.evidence.includes(
              "TOWNHAWLL_EXISTING_PERSON",
            ) &&
            old.biography.evidence.includes("TOWNHAWLL_EXISTING_PERSON") &&
            correction.biography.value === old.biography.value
          ))
      ) {
        // Assign field by field so the public person contract stays strongly typed.
        if (field === "name") merged.name = correction.name;
        else merged[field] = correction[field];
      }
    }
    return merged;
  });
  return {
    ...document,
    personDetails: [
      ...(document.personDetails ?? []).filter(
        (entry) => providerIdentityKey(entry.person.identity) !== key,
      ),
      resolved,
    ],
    edits: {
      ...document.edits,
      changes: { ...document.edits.changes, ...(people ? { people } : {}) },
    },
  };
}
function overlay<T extends object>(
  base: T,
  patch: { [K in keyof T]?: T[K] | undefined } | undefined,
): T {
  const result = { ...base };
  if (patch)
    for (const key of Object.keys(patch) as (keyof T)[]) {
      const value = patch[key];
      if (value !== undefined) result[key] = value;
    }
  return result;
}
export function values<T>(field: CandidateField<T[]>): T[] {
  return field.state === "known" ? field.value : [];
}
/** Use the editor's chosen portrait, then an eligible provider portrait for this person. */
export function editorialPersonPortrait(
  person: EditorialCandidate["people"][number] | undefined,
  selected: EditorialEdits["selectedMedia"],
): MediaCandidate | null {
  if (!person) return null;
  const portraits = values(person.media).filter(
    (image) =>
      image.owner.kind === "PERSON" &&
      image.purpose === "PERSON_IMAGE" &&
      providerIdentityKey(image.owner.identity) ===
        providerIdentityKey(person.identity) &&
      isSupportedMediaSource(image),
  );
  return (
    portraits.find((image) =>
      selected.some(
        (entry) =>
          entry.purpose === "PERSON_IMAGE" &&
          entry.key === mediaCandidateKey(image),
      ),
    ) ??
    portraits[0] ??
    null
  );
}
export function editorialField<T>(
  value: T,
  source: Provenance,
): CandidateField<T> {
  return {
    state: "known",
    value,
    certainty: "PROVIDED",
    evidence: ["EDITORIAL_EDIT"],
    provenance: source,
  };
}
export function editorialSlug(document: EditorialDocument): string {
  const release =
    document.edits.changes.title?.primaryReleaseDate ??
    document.source.title.primaryReleaseDate;
  return (
    titleSlug(document.edits.canonical.title, originalReleaseYear(release)) ??
    ""
  );
}
export function synchronizeEditorialSlug(
  document: EditorialDocument,
  edits = document.edits,
): EditorialEdits {
  return {
    ...edits,
    canonical: {
      ...edits.canonical,
      slug: editorialSlug({ ...document, edits }),
    },
  };
}
export function initialEditorialDocument(
  handoff: EditorialCandidateHandoff,
): EditorialDocument {
  return editorialDocumentSchema.parse({
    version: 1,
    generationWarnings: handoff.validation.warnings,
    source: handoff.candidate,
    ...(handoff.gameSupplement
      ? { gameSupplement: handoff.gameSupplement }
      : {}),
    edits: {
      overviewSelection: null,
      ...(handoff.candidate.title.type !== "GAME"
        ? {
            featuredCrew: recommendFeaturedCrew(
              handoff.candidate,
            ).recommendations.map((member) => member.person.identity),
            featuredCast: recommendFeaturedCast(
              handoff.candidate,
            ).recommendations.map((member) => member.person.identity),
          }
        : {}),
      canonicalTaxonomy: emptyTaxonomySelection(),
      canonical: {
        title: handoff.candidate.title.title,
        slug:
          titleSlug(
            handoff.candidate.title.title,
            originalReleaseYear(handoff.candidate.title.primaryReleaseDate),
          ) ?? "",
      },
      changes: {
        genres: editorialField([], handoff.candidate.title.mappings[0]!),
        keywords: editorialField([], handoff.candidate.title.mappings[0]!),
      },
      selectedMedia: [],
      selectedVideos: [],
      primaryVideoKey: null,
      duplicateResolution: handoff.duplicateResolution ?? null,
      visitedSteps: [1],
    },
  });
}

/** Explicit bulk intake selection from immutable provider evidence. */
export function providerDraftSelections(
  document: EditorialDocument,
  taxonomy: TaxonomySnapshot,
): EditorialEdits {
  const { source, edits } = document;
  const type = source.title.type;
  const terms = taxonomy.terms.filter(({ condition }) => condition === null);
  const genres = providerTaxonomyMatches(
    "genres",
    type,
    values(source.genres),
    terms,
  );
  const keywords = providerTaxonomyMatches(
    "keywords",
    type,
    [
      ...values(source.keywords),
      ...("game" in source ? values(source.game.themes) : []),
    ],
    terms,
  );
  const artwork = editorialMediaOptions(source);
  const selectedMedia = (["POSTER", "HERO_ART"] as const).flatMap((purpose) => {
    const eligible = artwork.filter(
      (option) =>
        option.image.owner.kind === "TITLE" &&
        option.purpose === purpose &&
        option.eligible,
    );
    const choice =
      eligible.find(({ recommended }) => recommended) ?? eligible[0];
    return choice ? [{ purpose, key: choice.key }] : [];
  });
  const videos = editorialProviderVideos(document);
  const trailer = videos.find(
    ({ key, category }) =>
      category === "TRAILER" && !editorialSeasonPromotion(document, key),
  );
  const distinctFranchises = [
    ...new Map(
      values(source.franchises).map((group) => [
        providerIdentityKey(group.identity),
        group,
      ]),
    ).values(),
  ];
  return {
    ...edits,
    canonicalTaxonomy: canonicalTaxonomySchema.parse({
      genreIds: genres.map(({ term }) => term.id),
      keywordIds: keywords.map(({ term }) => term.id),
      keywordEvidence: [],
    }),
    ...(source.title.overview.state === "known" && {
      overviewSelection: { source: "PROVIDER", operationId: null },
    }),
    changes: {
      ...edits.changes,
      ...(source.title.overview.state === "known" && {
        title: { ...edits.changes.title, overview: source.title.overview },
      }),
      ...(source.franchises.state === "known" && {
        franchises: { ...source.franchises, value: distinctFranchises },
      }),
    },
    selectedMedia,
    selectedVideos: videos.map(({ key }) => key),
    primaryVideoKey: trailer?.key ?? null,
  };
}
function changedTitle(
  title: TitleCandidate,
  changes: EditorialChanges,
): TitleCandidate {
  const { ageRatingOverride, ...titleEdits } = changes.title ?? {};
  const certifications = titleEdits.certifications ?? title.certifications;
  const certification = ageRatingOverride?.certification?.trim() || null;
  const ageRating = ageRatingOverride
    ? editorialField(
        {
          normalizedAgeRating: ageRatingOverride.bucket,
          source: "MANUAL" as const,
          effectiveCertification: certification,
          effectiveCertificationSystem: certification
            ? ageRatingOverride.system?.trim() || null
            : null,
          effectiveCertificationCountry: certification
            ? (ageRatingOverride.country ?? null)
            : null,
        },
        title.mappings[0]!,
      )
    : !titleEdits.certifications && certifications.state === "missing"
      ? title.ageRating
      : selectAgeRating(certifications, title.type);
  const rating = ageRating ? { ageRating } : {};
  if (title.type === "MOVIE")
    return {
      ...overlay(title, titleEdits),
      ...rating,
      metadata: overlay(title.metadata, changes.movie),
    };
  if (title.type === "SERIES")
    return {
      ...overlay(title, titleEdits),
      ...rating,
      metadata: overlay(title.metadata, changes.series),
    };
  return {
    ...overlay(title, titleEdits),
    ...rating,
    metadata: overlay(
      {
        ...title.metadata,
        modes: supportedProviderGameModes(title.metadata.modes, title.overview),
      },
      changes.gameMetadata,
    ),
  };
}
/** Shallow overlays keep the immutable provider evidence separate from editorial corrections. */
export function materializeEditorial(
  document: EditorialDocument,
): EditorialCandidate {
  const {
    source,
    edits: { changes },
  } = document;
  const {
    title: _title,
    movie: _movie,
    series: _series,
    gameMetadata: _gameMetadata,
    game: _game,
    requirements: _requirements,
    ...related
  } = changes;
  const materialized: EditorialCandidate =
    "game" in source
      ? {
          ...overlay(source, related),
          title: changedTitle(source.title, changes),
          game: overlay(source.game, changes.game),
        }
      : {
          ...overlay(source, related),
          title: changedTitle(source.title, changes),
        };
  materialized.franchises =
    changes.franchises ?? editorialField([], source.title.mappings[0]!);
  materialized.genres =
    changes.genres ?? editorialField([], source.title.mappings[0]!);
  materialized.keywords =
    changes.keywords ?? editorialField([], source.title.mappings[0]!);
  // Only an explicit editorial choice is authoritative. Legacy provider
  // inferences remain in source evidence but must never preselect the control.
  materialized.title.isAnime = changes.title?.isAnime ?? missing;
  materialized.people = source.people.map(
    (person) =>
      changes.people?.find(
        (entry) =>
          providerIdentityKey(entry.identity) ===
          providerIdentityKey(person.identity),
      ) ??
      document.personDetails?.find(
        (entry) =>
          providerIdentityKey(entry.person.identity) ===
          providerIdentityKey(person.identity),
      )?.person ??
      person,
  );
  if (materialized.watchProviders.state === "known")
    materialized.watchProviders = {
      ...materialized.watchProviders,
      value: indiaWatchProviders(materialized.watchProviders.value),
    };
  if (
    source.title.videos.state === "known" ||
    document.edits.customVideos?.length
  )
    materialized.title.videos = editorialField(
      editorialVideos(document),
      source.title.mappings[0]!,
    );
  return materialized;
}

/** Missing career data can be retried without treating a short fallback as complete enrichment. */
export function biographyNeedsPreparation(
  document: EditorialDocument,
  identity: EditorialCandidate["people"][number]["identity"],
) {
  if (identity.provider !== "TMDB") return false;
  const key = providerIdentityKey(identity);
  if (
    document.biographyReviews?.some(
      (row) => providerIdentityKey(row.identity) === key,
    )
  )
    return false;
  const proposal = document.biographies?.find(
    (row) => providerIdentityKey(row.identity) === key,
  );
  if (
    !proposal ||
    proposal.method === "UNAVAILABLE" ||
    proposal.rulesVersion !== BIOGRAPHY_RULES_VERSION
  )
    return true;
  const person =
    document.personDetails?.find(
      (row) => providerIdentityKey(row.person.identity) === key,
    )?.person ??
    document.source.people.find(
      (row) => providerIdentityKey(row.identity) === key,
    );
  return (
    ["SHORT", "NEEDS_REVIEW"].includes(proposal.quality) &&
    person?.careerCredits?.state !== "known"
  );
}

/** The working input is separate from the server-recorded acceptance of that exact text. */
export function biographyInputField(
  document: EditorialDocument,
  person: EditorialCandidate["people"][number],
) {
  const key = providerIdentityKey(person.identity),
    correction = document.edits.changes.people?.find(
      (row) => providerIdentityKey(row.identity) === key,
    ),
    resolved =
      document.personDetails?.find(
        (row) => providerIdentityKey(row.person.identity) === key,
      )?.person ??
      document.source.people.find(
        (row) => providerIdentityKey(row.identity) === key,
      ) ??
      person;
  if (
    document.edits.clearedBiographies?.some(
      (identity) => providerIdentityKey(identity) === key,
    )
  )
    return missing;
  if (
    correction &&
    (JSON.stringify(correction.biography) !==
      JSON.stringify(resolved.biography) ||
      (correction.biography.state === "known" &&
        correction.biography.evidence.some((value) =>
          ["EDITORIAL_EDIT", "BIOGRAPHY_INPUT"].includes(value),
        )))
  )
    return correction.biography;
  if (
    resolved.biography.state === "known" &&
    resolved.biography.evidence.includes("TOWNHAWLL_EXISTING_PERSON")
  )
    return resolved.biography;
  const proposed = document.biographies?.find(
    (row) => providerIdentityKey(row.identity) === key,
  );
  return proposed?.text
    ? {
        ...editorialField(proposed.text, proposed.provenance),
        evidence: ["BIOGRAPHY_INPUT"],
      }
    : resolved.biography;
}
export function biographyIsAccepted(
  document: EditorialDocument,
  person: EditorialCandidate["people"][number],
) {
  const input = biographyInputField(document, person);
  if (input.state !== "known" || !input.value.trim()) return false;
  const key = providerIdentityKey(person.identity);
  const review = document.biographyReviews?.find(
    (review) => providerIdentityKey(review.identity) === key,
  );
  if (review?.decision === "REJECTED") return false;
  if (review?.decision === "ACCEPTED" && review.text === input.value.trim())
    return true;
  return biographyReusesCatalogue(document, person, input);
}

export function biographyReusesCatalogue(
  document: EditorialDocument,
  person: EditorialCandidate["people"][number],
  input = biographyInputField(document, person),
) {
  if (input.state !== "known" || !input.value.trim()) return false;
  const key = providerIdentityKey(person.identity);
  const matched = document.personDetails?.find(
    (row) =>
      row.existingPersonId && providerIdentityKey(row.person.identity) === key,
  )?.person.biography;
  return (
    matched?.state === "known" &&
    matched.evidence.includes("TOWNHAWLL_EXISTING_PERSON") &&
    matched.value.trim() === input.value.trim()
  );
}
export function acceptedPersonBiography(
  document: EditorialDocument,
  person: EditorialCandidate["people"][number],
) {
  return biographyIsAccepted(document, person)
    ? biographyInputField(document, person)
    : missing;
}
function initializeBiographyInputs(
  document: EditorialDocument,
): EditorialEdits {
  let edits = document.edits;
  const identities = [
    ...(document.biographies ?? []).map((proposal) => proposal.identity),
    ...(edits.featuredCast ?? []),
    ...(edits.featuredCrew ?? []),
  ];
  for (const identity of new Map(
    identities.map((identity) => [providerIdentityKey(identity), identity]),
  ).values()) {
    const person =
      edits.changes.people?.find(
        (person) =>
          providerIdentityKey(person.identity) ===
          providerIdentityKey(identity),
      ) ??
      document.personDetails?.find(
        (row) =>
          providerIdentityKey(row.person.identity) ===
          providerIdentityKey(identity),
      )?.person ??
      document.source.people.find(
        (person) =>
          providerIdentityKey(person.identity) ===
          providerIdentityKey(identity),
      );
    if (!person) continue;
    const input = biographyInputField({ ...document, edits }, person),
      biography =
        input.state === "known" &&
        !input.evidence.some(
          (value) =>
            value === "EDITORIAL_EDIT" ||
            value === "BIOGRAPHY_INPUT" ||
            value === "TOWNHAWLL_EXISTING_PERSON",
        )
          ? {
              ...input,
              evidence: [...input.evidence.slice(0, 29), "BIOGRAPHY_INPUT"],
            }
          : input;
    if (JSON.stringify(biography) === JSON.stringify(person.biography))
      continue;
    edits = {
      ...edits,
      changes: {
        ...edits.changes,
        people: [
          ...(edits.changes.people ?? []).filter(
            (row) =>
              providerIdentityKey(row.identity) !==
              providerIdentityKey(person.identity),
          ),
          { ...person, biography },
        ],
      },
    };
  }
  return edits;
}
export function featuredBiographyIssues(document: EditorialDocument) {
  const candidate = materializeEditorial(document),
    members = [
      ...new Map(
        [
          ...selectedFeaturedCast(candidate, document.edits.featuredCast),
          ...selectedFeaturedCrew(candidate, document.edits.featuredCrew),
        ].map((member) => [
          providerIdentityKey(member.person.identity),
          member,
        ]),
      ).values(),
    ];
  return members.flatMap(({ person }) => {
    if (biographyIsAccepted(document, person)) return [];
    const input = biographyInputField(document, person),
      index = candidate.people.findIndex(
        (row) =>
          providerIdentityKey(row.identity) ===
          providerIdentityKey(person.identity),
      );
    return [
      {
        code:
          input.state === "known" && input.value.trim()
            ? "FEATURED_BIOGRAPHY_ACCEPTANCE_REQUIRED"
            : "FEATURED_BIOGRAPHY_REQUIRED",
        path: `people.${index}.biography`,
      },
    ];
  });
}
/** Explicit empty biographies must survive provider and catalogue refreshes too. */
export function editPersonBiography(
  edits: EditorialEdits,
  person: EditorialCandidate["people"][number],
  text: string,
): EditorialEdits {
  const key = providerIdentityKey(person.identity),
    cleared = (edits.clearedBiographies ?? []).filter(
      (identity) => providerIdentityKey(identity) !== key,
    );
  return {
    ...edits,
    clearedBiographies: text.trim() ? cleared : [...cleared, person.identity],
    changes: {
      ...edits.changes,
      people: [
        ...(edits.changes.people ?? []).filter(
          (row) => providerIdentityKey(row.identity) !== key,
        ),
        {
          ...person,
          biography: text.trim()
            ? editorialField(text, person.provenance)
            : missing,
        },
      ],
    },
  };
}
/** Editorial labels are separate from the original provider record. */
export function editorialVideos(document: EditorialDocument): VideoCandidate[] {
  const provenance = document.source.title.mappings[0]!;
  const customs: VideoCandidate[] = (document.edits.customVideos ?? []).map(
    (video) => ({
      platform: video.platform,
      externalKey: video.externalKey,
      providerVideoId: null,
      name: video.label,
      type: editorialField(video.type, provenance),
      official: missing,
      languageCode: missing,
      provenance,
      sourceType: "EDITORIAL",
    }),
  );
  return [
    ...new Map(
      [...values(document.source.title.videos), ...customs].map((video) => [
        videoCandidateKey(video),
        video,
      ]),
    ).values(),
  ].map((video) => {
    const correction = document.edits.videoLabels?.find(
      (row) => row.key === videoCandidateKey(video),
    );
    return correction
      ? {
          ...video,
          name: correction.label,
          type: editorialField(correction.type, provenance),
        }
      : video;
  });
}
export interface EditorialMediaOption {
  key: string;
  purpose: EditorialEdits["selectedMedia"][number]["purpose"];
  image: MediaCandidate;
  recommended: boolean;
  eligible: boolean;
  reason: string;
  slot: string;
}
/** Compatibility for saved drafts created before the single-season poster policy. */
export function currentEditorialEdits(
  document: EditorialDocument,
): EditorialEdits {
  let edits = initializeBiographyInputs({
    ...document,
    edits: synchronizeEditorialSlug(document),
  });
  const retiredArtwork = assessedTitleLogoKeys(document.source.recommendations);
  if (retiredArtwork.size)
    edits = {
      ...edits,
      selectedMedia: edits.selectedMedia.filter(
        ({ key }) => !retiredArtwork.has(key),
      ),
    };
  if (edits.overviewSelection === undefined && edits.changes.title?.overview)
    edits = {
      ...edits,
      overviewSelection: { source: "CUSTOM", operationId: null },
    };
  if (
    edits.primaryVideoKey &&
    editorialSeasonPromotion(document, edits.primaryVideoKey)
  )
    edits = { ...edits, primaryVideoKey: null };
  const sourceSelection = document.source.recommendations?.video;
  if (
    sourceSelection &&
    (edits.selectedVideos.length || edits.videoLabels?.length)
  ) {
    const eligible = new Set(
      eligibleEditorialProviderVideos(document).map(({ key }) => key),
    );
    const formerlyEligible = [
      ...(sourceSelection.recommended ? [sourceSelection.recommended] : []),
      ...sourceSelection.alternatives,
    ].filter(({ key }) => !eligible.has(key));
    if (formerlyEligible.length) {
      const removed = new Set(formerlyEligible.map(({ key }) => key));
      edits = {
        ...edits,
        selectedVideos: edits.selectedVideos.filter((key) => !removed.has(key)),
        primaryVideoKey:
          edits.primaryVideoKey && removed.has(edits.primaryVideoKey)
            ? null
            : edits.primaryVideoKey,
        ...(edits.videoLabels
          ? {
              videoLabels: edits.videoLabels.filter(
                ({ key }) => !removed.has(key),
              ),
            }
          : {}),
      };
    }
  }
  if (hasMultipleSeasons(document.source)) return edits;
  const seasonKeys = new Set(
    values(document.source.seasons).flatMap((season) =>
      values(season.media).map(mediaCandidateKey),
    ),
  );
  return {
    ...edits,
    selectedMedia: edits.selectedMedia.filter(
      (selected) => !seasonKeys.has(selected.key),
    ),
  };
}
export function editorialMediaOptions(
  source: EditorialCandidate,
): EditorialMediaOption[] {
  const result: EditorialMediaOption[] = [];
  const retiredArtwork = assessedTitleLogoKeys(source.recommendations);
  for (const purpose of ["POSTER", "HERO_ART"] as const) {
    const selection =
      purpose === "POSTER"
        ? source.recommendations?.poster
        : source.recommendations?.hero;
    if (selection)
      for (const entry of [
        ...(selection.recommended ? [selection.recommended] : []),
        ...selection.alternatives,
        ...selection.rejected,
      ]) {
        if (retiredArtwork.has(entry.key)) continue;
        result.push({
          key: entry.key,
          purpose,
          image: entry.candidate,
          recommended: entry.state === "RECOMMENDED",
          eligible: entry.state !== "REJECTED",
          reason:
            entry.recommendationReason ??
            (entry.reasons.map((r) => r.message).join(" ") ||
              "Eligible alternative; inspect composition and crop."),
          slot: `${providerIdentityKey(entry.candidate.owner.identity)}:${purpose}`,
        });
      }
  }
  const images = [
    ...values(source.title.media),
    ...source.people.flatMap((p) => values(p.media)),
    ...values(source.seasons).flatMap((s) => values(s.media)),
  ];
  for (const image of images) {
    if (
      !image.purpose ||
      (image.owner.kind === "SEASON" && !hasMultipleSeasons(source)) ||
      (image.owner.kind === "TITLE" && source.recommendations)
    )
      continue;
    const key = mediaCandidateKey(image),
      purpose = image.purpose;
    result.push({
      key,
      purpose,
      image,
      recommended: false,
      eligible: isSupportedMediaSource(image),
      reason:
        image.width === null || image.height === null
          ? "Dimensions unknown; inspect before retaining."
          : "Provider candidate; inspect before retaining.",
      slot: `${providerIdentityKey(image.owner.identity)}:${purpose}`,
    });
  }
  return [
    ...new Map(
      result.map((item) => [`${item.key}:${item.purpose}`, item]),
    ).values(),
  ];
}
export function selectEditorialMedia(
  selected: EditorialEdits["selectedMedia"],
  option: EditorialMediaOption,
  options: readonly EditorialMediaOption[],
): EditorialEdits["selectedMedia"] {
  if (!option.eligible) return selected;
  const active = selected.some(
    (s) => s.key === option.key && s.purpose === option.purpose,
  );
  const without = selected.filter(
    (s) =>
      s.key !== option.key &&
      !options.some(
        (o) =>
          o.slot === option.slot && o.key === s.key && o.purpose === s.purpose,
      ),
  );
  return active
    ? without
    : [...without, { key: option.key, purpose: option.purpose }];
}

/** Resolve optional artwork per owner, retaining an explicit choice or exclusion. */
export function optionalEditorialArtwork(
  source: EditorialCandidate,
  edits: EditorialEdits,
) {
  const seasons = new Set(
    values(source.seasons)
      .filter(({ seasonNumber }) => seasonNumber > 0)
      .map(({ identity }) => providerIdentityKey(identity)),
  );
  const excluded = new Set(edits.excludedArtworkSlots);
  const selected = new Set(edits.selectedMedia.map(({ key }) => key));
  const choices = new Map<string, EditorialMediaOption>();
  for (const option of editorialMediaOptions(source)) {
    const { image, slot, purpose } = option;
    if (
      !option.eligible ||
      excluded.has(slot) ||
      !isSupportedMediaSource(image) ||
      !!URL.parse(image.sourceUrl)?.hash ||
      image.owner.identity.provider !== "TMDB" ||
      image.provenance.identity.provider !== "TMDB" ||
      !(
        (image.owner.kind === "PERSON" && purpose === "PERSON_IMAGE") ||
        (image.owner.kind === "SEASON" &&
          purpose === "POSTER" &&
          (selected.has(option.key) ||
            seasons.has(providerIdentityKey(image.owner.identity))))
      )
    )
      continue;
    if (!choices.has(slot) || selected.has(option.key))
      choices.set(slot, option);
  }
  return [...choices.values()];
}

export function toggleOptionalEditorialArtwork(
  edits: EditorialEdits,
  option: EditorialMediaOption,
  options: readonly EditorialMediaOption[],
  isSelected: boolean,
): EditorialEdits {
  const selectedMedia = edits.selectedMedia.filter(
    (selection) =>
      !options.some(
        ({ slot, key }) => slot === option.slot && key === selection.key,
      ),
  );
  const exclusions = (edits.excludedArtworkSlots ?? []).filter(
    (slot) => slot !== option.slot,
  );
  return {
    ...edits,
    selectedMedia: isSelected
      ? selectedMedia
      : [...selectedMedia, { key: option.key, purpose: option.purpose }],
    excludedArtworkSlots: isSelected
      ? [...exclusions, option.slot]
      : exclusions,
  };
}
/** Draft saves enforce structure/ownership of references, while allowing unfinished editorial content. */
export function validateEditorialEdits(
  document: EditorialDocument,
  input: unknown,
): EditorialEdits {
  if (new TextEncoder().encode(JSON.stringify(input)).byteLength > 1024 * 1024)
    throw new EditorialDraftError("INVALID_INPUT");
  const parsed = editorialEditsSchema.safeParse(input);
  if (!parsed.success) throw new EditorialDraftError("INVALID_INPUT");
  const edits = currentEditorialEdits({ ...document, edits: parsed.data }),
    source = document.source,
    changes = edits.changes,
    materialized = materializeEditorial({ ...document, edits });
  const crew = new Set(
    availableFeaturedCrew(materialized).map((member) =>
      providerIdentityKey(member.person.identity),
    ),
  );
  const cast = new Set(
    availableFeaturedCast(materialized).map((member) =>
      providerIdentityKey(member.person.identity),
    ),
  );
  const sourcePeople = new Set(
    source.people.map((person) => providerIdentityKey(person.identity)),
  );
  if (
    edits.clearedBiographies?.some(
      (identity) =>
        !sourcePeople.has(providerIdentityKey(identity)) ||
        !edits.changes.people?.some(
          (person) =>
            providerIdentityKey(person.identity) ===
              providerIdentityKey(identity) &&
            person.biography.state === "missing",
        ),
    ) ||
    edits.featuredCast?.some(
      (identity) =>
        !cast.has(providerIdentityKey(identity)) ||
        !sourcePeople.has(providerIdentityKey(identity)),
    ) ||
    edits.featuredCrew?.some(
      (identity) =>
        !crew.has(providerIdentityKey(identity)) ||
        !sourcePeople.has(providerIdentityKey(identity)),
    )
  )
    throw new EditorialDraftError("INVALID_INPUT");
  if (
    (source.title.type !== "MOVIE" && changes.movie) ||
    (source.title.type !== "SERIES" && (changes.series || changes.seasons)) ||
    (source.title.type === "GAME" &&
      (changes.watchProviders || edits.manualWatchProviders?.length)) ||
    (source.title.type !== "GAME" &&
      (changes.game || changes.gameMetadata || changes.requirements))
  )
    throw new EditorialDraftError("INVALID_INPUT");
  const availabilityKeys = new Set<string>();
  if (changes.watchProviders?.state === "known") {
    for (const row of changes.watchProviders.value) {
      const original = values(source.watchProviders).find(
        (value) =>
          providerIdentityKey(value.identity) ===
            providerIdentityKey(row.identity) &&
          value.regionCode === row.regionCode,
      );
      const canonicalName =
        original && indiaWatchProviders([original])[0]?.name;
      const key = `${providerIdentityKey(row.identity)}:${row.regionCode}:${row.accessType}`;
      if (
        !original ||
        availabilityKeys.has(key) ||
        (row.name !== original.name && row.name !== canonicalName) ||
        row.sourceUrl !== original.sourceUrl ||
        row.logoUrl !== original.logoUrl ||
        row.displayPriority !== original.displayPriority ||
        row.attribution !== original.attribution ||
        JSON.stringify(row.provenance) !==
          JSON.stringify(original.provenance) ||
        watchUrlError(original.name, row.watchUrl)
      )
        throw new EditorialDraftError("INVALID_INPUT");
      availabilityKeys.add(key);
    }
  }
  for (const row of edits.manualWatchProviders ?? []) {
    const key = `${row.watchProviderId}:${row.regionCode}:${row.accessType}`;
    if (availabilityKeys.has(key))
      throw new EditorialDraftError("INVALID_INPUT");
    availabilityKeys.add(key);
  }
  const options = editorialMediaOptions(source),
    slots = new Set<string>();
  for (const selected of edits.selectedMedia) {
    const option = options.find(
      (o) => o.key === selected.key && o.purpose === selected.purpose,
    );
    if (
      !option?.eligible ||
      slots.has(option.slot) ||
      edits.excludedArtworkSlots?.includes(option.slot)
    )
      throw new EditorialDraftError("INVALID_INPUT");
    slots.add(option.slot);
  }
  const eligibleVideos = new Set(
    eligibleEditorialProviderVideos(document).map((v) => v.key),
  );
  const videoDocument = { ...document, edits };
  const customKeys = (edits.customVideos ?? []).map((video) =>
    videoCandidateKey(video),
  );
  const sourceKeys = new Set(
    values(source.title.videos).map(videoCandidateKey),
  );
  if (
    new Set(customKeys).size !== customKeys.length ||
    customKeys.some((key) => sourceKeys.has(key))
  )
    throw new EditorialDraftError("INVALID_INPUT");
  for (const key of customKeys) eligibleVideos.add(key);
  if (
    new Set(edits.videoLabels?.map((row) => row.key)).size !==
      (edits.videoLabels?.length ?? 0) ||
    edits.videoLabels?.some((row) => !eligibleVideos.has(row.key))
  )
    throw new EditorialDraftError("INVALID_INPUT");
  // Structural validation also applies to manually added video categories.
  if (
    source.title.type !== "GAME" &&
    editorialVideos(videoDocument).some(
      (video) =>
        video.type.state === "known" &&
        video.type.value === "GAMEPLAY" &&
        edits.selectedVideos.includes(videoCandidateKey(video)),
    )
  )
    throw new EditorialDraftError("INVALID_INPUT");
  if (
    new Set(edits.selectedVideos).size !== edits.selectedVideos.length ||
    edits.selectedVideos.some((key) => !eligibleVideos.has(key)) ||
    (edits.primaryVideoKey &&
      !edits.selectedVideos.includes(edits.primaryVideoKey))
  )
    throw new EditorialDraftError("INVALID_INPUT");
  if (changes.people)
    for (const person of changes.people) {
      const old =
        (document.personDetails?.map((entry) => entry.person) ?? []).find(
          (p) =>
            providerIdentityKey(p.identity) ===
            providerIdentityKey(person.identity),
        ) ??
        source.people.find(
          (p) =>
            providerIdentityKey(p.identity) ===
            providerIdentityKey(person.identity),
        );
      if (
        !old ||
        JSON.stringify(person.aliases) !== JSON.stringify(old.aliases) ||
        JSON.stringify(person.media) !== JSON.stringify(old.media) ||
        JSON.stringify(person.careerCredits) !==
          JSON.stringify(old.careerCredits) ||
        JSON.stringify(person.provenance) !== JSON.stringify(old.provenance)
      )
        throw new EditorialDraftError("INVALID_INPUT");
    }
  if (changes.seasons)
    for (const season of values(changes.seasons)) {
      const old = values(source.seasons).find(
        (s) =>
          providerIdentityKey(s.identity) ===
          providerIdentityKey(season.identity),
      );
      if (
        !old ||
        JSON.stringify(season.overview) !== JSON.stringify(old.overview) ||
        JSON.stringify(season.averageEpisodeRuntime) !==
          JSON.stringify(old.averageEpisodeRuntime) ||
        JSON.stringify(season.media) !== JSON.stringify(old.media) ||
        JSON.stringify(season.provenance) !== JSON.stringify(old.provenance) ||
        providerIdentityKey(season.seriesIdentity) !==
          providerIdentityKey(old.seriesIdentity)
      )
        throw new EditorialDraftError("INVALID_INPUT");
    }
  const franchises = values(changes.franchises ?? missing);
  if (
    new Set(franchises.map((row) => providerIdentityKey(row.identity))).size !==
      franchises.length ||
    franchises.some(
      (row) =>
        !values(source.franchises).some(
          (original) =>
            providerIdentityKey(original.identity) ===
              providerIdentityKey(row.identity) &&
            JSON.stringify(original.provenance) ===
              JSON.stringify(row.provenance),
        ),
    )
  )
    throw new EditorialDraftError("INVALID_INPUT");
  for (const key of [
    "genres",
    "keywords",
    "companies",
    "franchises",
  ] as const) {
    const updated = changes[key];
    if (updated?.state === "known") {
      const identities = new Set(
        values(source[key]).map((row) => providerIdentityKey(row.identity)),
      );
      if (
        updated.value.some(
          (row) => !identities.has(providerIdentityKey(row.identity)),
        )
      )
        throw new EditorialDraftError("INVALID_INPUT");
    }
  }
  if (
    changes.requirements &&
    new Set(changes.requirements.map((row) => `${row.platform}:${row.tier}`))
      .size !== changes.requirements.length
  )
    throw new EditorialDraftError("INVALID_INPUT");
  return edits;
}
/** Project the reviewed contributors and media without removing draft evidence. */
export function acceptedEditorialSubmission(document: EditorialDocument) {
  const source = materializeEditorial(document),
    edits = currentEditorialEdits(document),
    videos = new Set(edits.selectedVideos);
  const contributorKeys = (members: ReturnType<typeof selectedFeaturedCast>) =>
    new Set(members.map(({ person }) => providerIdentityKey(person.identity)));
  const cast = contributorKeys(
    selectedFeaturedCast(source, edits.featuredCast),
  );
  const crew = contributorKeys(
    selectedFeaturedCrew(source, edits.featuredCrew),
  );
  const people = source.people.filter(({ identity }) => {
    const key = providerIdentityKey(identity);
    return cast.has(key) || crew.has(key);
  });
  const portraits = new Set(
    people.flatMap(({ media }) => values(media).map(mediaCandidateKey)),
  );
  const selectedMedia = edits.selectedMedia.filter(
    ({ key, purpose }) => purpose !== "PERSON_IMAGE" || portraits.has(key),
  );
  const selectedKeys = new Set(selectedMedia.map(({ key }) => key));
  for (const { key, purpose } of optionalEditorialArtwork(source, edits)) {
    if (selectedMedia.length >= 100) break;
    if (
      selectedKeys.has(key) ||
      (purpose === "PERSON_IMAGE" && !portraits.has(key))
    )
      continue;
    selectedMedia.push({ key, purpose });
  }
  const keys = new Set(selectedMedia.map(({ key }) => key));
  const images = (
    field: CandidateField<MediaCandidate[]>,
  ): CandidateField<MediaCandidate[]> =>
    field.state === "known"
      ? {
          ...field,
          value: field.value.filter((i) => keys.has(mediaCandidateKey(i))),
        }
      : field;
  const { recommendations: _recommendations, ...candidate } = source;
  return {
    canonical: { ...edits.canonical, type: source.title.type },
    externalFranchises: edits.externalFranchises ?? [],
    catalogueFranchises: edits.catalogueFranchises ?? [],
    manualFranchises: edits.manualFranchises ?? [],
    canonicalTaxonomy: edits.canonicalTaxonomy ?? emptyTaxonomySelection(),
    manualWatchProviders: edits.manualWatchProviders ?? [],
    candidate: {
      ...candidate,
      title: {
        ...source.title,
        media: images(source.title.media),
        videos:
          source.title.videos.state === "known"
            ? {
                ...source.title.videos,
                value: source.title.videos.value.filter((v) =>
                  videos.has(videoCandidateKey(v)),
                ),
              }
            : source.title.videos,
      },
      credits:
        source.credits.state === "known"
          ? {
              ...source.credits,
              value: source.credits.value.filter((credit) =>
                (credit.type === "CAST" ? cast : crew).has(
                  providerIdentityKey(credit.personIdentity),
                ),
              ),
            }
          : source.credits,
      people: people.map((p) => ({
        ...p,
        biography: acceptedPersonBiography(document, p),
        media: images(p.media),
      })),
      seasons:
        source.seasons.state === "known"
          ? {
              ...source.seasons,
              value: source.seasons.value.map((s) => ({
                ...s,
                media: images(s.media),
              })),
            }
          : source.seasons,
    },
    ...(document.gameSupplement
      ? { gameSupplement: document.gameSupplement }
      : {}),
    selectedMedia,
    selectedVideos: edits.primaryVideoKey
      ? [
          edits.primaryVideoKey,
          ...edits.selectedVideos.filter(
            (key) => key !== edits.primaryVideoKey,
          ),
        ]
      : edits.selectedVideos,
  };
}
/** Empty editor rows remain drafts, rather than invented requirement records. */
export function editorialRequirements(
  document: EditorialDocument,
  includeEmpty = false,
) {
  const supplement = document.gameSupplement;
  const storefrontRows = values(supplement?.systemRequirements ?? missing);
  const sourceTitle = document.source.title;
  const appName =
    supplement?.name.state === "known" ? supplement.name.value : null;
  const applicable =
    sourceTitle.type === "GAME" &&
    appName &&
    supplement &&
    comparisonKey(appName) === comparisonKey(sourceTitle.title) &&
    (["DLC", "EXPANSION"].includes(sourceTitle.metadata.gameType)
      ? supplement.appType === "DLC"
      : supplement.appType === "GAME");
  const safeRows = applicable
    ? storefrontRows.filter((row) => {
        const support = supplement.platformSupport.find(
          ({ platform }) => platform === row.platform,
        )?.supported;
        const os = row.os?.trim();
        const namedPlatform =
          os && /^(?:apple |mac ?os|os x)/iu.test(os)
            ? "MACOS"
            : os &&
                /^(?:(?:32|64)[- ]bit\s+)?(?:microsoft\s+)?windows\b/iu.test(os)
              ? "WINDOWS"
              : os && /^(?:linux|ubuntu|steam ?os|debian|fedora)\b/iu.test(os)
                ? "LINUX"
                : null;
        return (
          !(support?.state === "known" && !support.value) &&
          (!namedPlatform || namedPlatform === row.platform)
        );
      })
    : [];
  const rows =
    document.edits.changes.requirements ??
    safeRows.map(
      ({ provenance: _provenance, originalText: _originalText, ...row }) => row,
    );
  const steamSource = /^Steam Store(?:\s|$)/iu;
  const safePairs = new Map(
    safeRows.map((row) => [`${row.platform}:${row.tier}`, row]),
  );
  return rows
    .filter((row) => {
      if (steamSource.test(row.source)) {
        const sourceRow = safePairs.get(`${row.platform}:${row.tier}`);
        const taggedAppId = /^Steam Store · app (\d+) ·/iu.exec(
          row.source,
        )?.[1];
        if (
          !sourceRow ||
          (taggedAppId
            ? taggedAppId !== supplement?.identity.id
            : sourceRow.rawText !== row.rawText)
        ) {
          return false;
        }
      }
      return Boolean(
        includeEmpty ||
        row.rawText.trim() ||
        row.os ||
        row.cpu ||
        row.gpu ||
        row.ramMb ||
        row.storageMb ||
        row.directX ||
        row.additionalNotes,
      );
    })
    .map((row) =>
      steamSource.test(row.source) && supplement && appName
        ? {
            ...row,
            source:
              `Steam Store · app ${supplement.identity.id} · ${appName}`.slice(
                0,
                200,
              ),
          }
        : row,
    );
}
export function editorialIssueStep(path: string): number {
  if (path === "duplicates") return 7;
  if (path.startsWith("canonicalTaxonomy")) return 3;
  if (/aliases|isAnime/.test(path)) return 1;
  if (
    /runtimeMinutes|averageEpisodeRuntime|numberOfSeasons|numberOfEpisodes|lastAirDate/.test(
      path,
    )
  )
    return 6;
  if (/selected|media|video/i.test(path)) return 2;
  if (/genre|keyword|theme|certif|gameType|modes/.test(path)) return 3;
  if (
    /anguage|ountries|Country|watchProvider|releaseEvents|platform/i.test(path)
  )
    return 4;
  if (
    /featuredCast|featuredCrew|people|credits|companies|franchise|season|relationship/.test(
      path,
    )
  )
    return 5;
  if (/requirement|completion|Supplement/.test(path)) return 6;
  return 1;
}
export { franchiseEvidence, franchiseNameKey } from "./franchise-evidence.ts";
