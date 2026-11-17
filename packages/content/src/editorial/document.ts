import { emptyTaxonomySelection } from "../taxonomy/index.ts";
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
} from "@townhawll/integrations/selection";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { selectAgeRating } from "@townhawll/integrations/normalization";
import { hasMultipleSeasons, indiaWatchProviders } from "./policy.ts";
import { originalReleaseYear, titleSlug } from "../title-slugs.ts";
import { watchUrlError } from "../watch-availability.ts";
export { watchUrlError } from "../watch-availability.ts";
export {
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
      if (JSON.stringify(correction[field]) !== JSON.stringify(old[field])) {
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
function changedTitle(
  title: TitleCandidate,
  changes: EditorialChanges,
): TitleCandidate {
  const rating = changes.title?.certifications
    ? { ageRating: selectAgeRating(changes.title.certifications, title.type) }
    : {};
  if (title.type === "MOVIE")
    return {
      ...overlay(title, changes.title),
      ...rating,
      metadata: overlay(title.metadata, changes.movie),
    };
  if (title.type === "SERIES")
    return {
      ...overlay(title, changes.title),
      ...rating,
      metadata: overlay(title.metadata, changes.series),
    };
  return {
    ...overlay(title, changes.title),
    ...rating,
    metadata: overlay(title.metadata, changes.gameMetadata),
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
  purpose: "POSTER" | "HERO_ART" | "PERSON_IMAGE" | "LOGO";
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
  const edits = synchronizeEditorialSlug(document);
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
      ])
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
  const images = [
    ...values(source.title.media),
    ...source.people.flatMap((p) => values(p.media)),
    ...values(source.seasons).flatMap((s) => values(s.media)),
  ];
  for (const image of images) {
    if (
      !image.purpose ||
      (image.owner.kind === "SEASON" && !hasMultipleSeasons(source)) ||
      (image.owner.kind === "TITLE" &&
        image.purpose !== "LOGO" &&
        source.recommendations)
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
    changes = edits.changes;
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
    if (!option?.eligible || slots.has(option.slot))
      throw new EditorialDraftError("INVALID_INPUT");
    slots.add(option.slot);
  }
  const eligibleVideos = new Set(
    [
      ...(source.recommendations?.video.recommended
        ? [source.recommendations.video.recommended]
        : []),
      ...(source.recommendations?.video.alternatives ?? []),
    ].map((v) => v.key),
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
        JSON.stringify(person.media) !== JSON.stringify(old.media) ||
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
        JSON.stringify(season.media) !== JSON.stringify(old.media) ||
        JSON.stringify(season.provenance) !== JSON.stringify(old.provenance) ||
        providerIdentityKey(season.seriesIdentity) !==
          providerIdentityKey(old.seriesIdentity)
      )
        throw new EditorialDraftError("INVALID_INPUT");
    }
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
/** Only explicitly retained media references cross the accepted-content boundary. */
export function acceptedEditorialSubmission(document: EditorialDocument) {
  const source = materializeEditorial(document),
    edits = currentEditorialEdits(document),
    keys = new Set(edits.selectedMedia.map((s) => s.key)),
    videos = new Set(edits.selectedVideos);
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
      people: source.people.map((p) => ({ ...p, media: images(p.media) })),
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
    selectedMedia: edits.selectedMedia,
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
export function editorialRequirements(document: EditorialDocument) {
  const rows =
    document.edits.changes.requirements ??
    (document.gameSupplement?.systemRequirements.state === "known"
      ? document.gameSupplement.systemRequirements.value.map(
          ({ provenance: _provenance, originalText: _originalText, ...row }) =>
            row,
        )
      : []);
  return rows.filter(
    (row) =>
      row.rawText.trim() ||
      row.os ||
      row.cpu ||
      row.gpu ||
      row.ramMb ||
      row.storageMb ||
      row.directX ||
      row.additionalNotes,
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
  if (/people|credits|companies|franchise|season|relationship/.test(path))
    return 5;
  if (/requirement|completion|Supplement/.test(path)) return 6;
  return 1;
}
