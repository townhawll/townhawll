import {
  catalogueFranchisesSchema,
  externalFranchisesSchema,
  manualFranchisesSchema,
} from "../franchise-contracts.ts";
import { canonicalTaxonomySchema } from "../taxonomy/index.ts";
import { z } from "zod";
import {
  audioLanguageCode,
  normalizeCountryCode,
} from "@townhawll/integrations/normalization";
import { providerIdentitySchema } from "@townhawll/integrations/identity";
import {
  titleDetailsCandidateSchema,
  personCandidateSchema,
  seasonCandidateSchema,
} from "@townhawll/integrations/catalogue-candidates";
import {
  titleCandidateSchema,
  candidateFieldSchema,
  aliasCandidateSchema,
  certificationSchema,
  ageRatingBucketSchema,
  releaseDateSchema,
  mediaPurposeSchema,
} from "@townhawll/integrations/contracts";
import { gameDetailsCandidateSchema } from "@townhawll/integrations/game-candidates";
import {
  gameSupplementCandidateSchema,
  gameSystemRequirementCandidateSchema,
} from "@townhawll/integrations/game-supplements";
import type {
  DuplicateCheckResult,
  ImportValidationIssue,
} from "../contracts.ts";
import { manualWatchAvailabilitySchema } from "../watch-availability.ts";
import {
  canonicalGameClassificationSchema,
  draftGameChildrenSchema,
  relatedGameCandidateSchema,
  relatedGameReviewSchema,
  gameChildInputSchema,
  gameImportClassificationSchema,
} from "../game-child-contracts.ts";
import {
  biographyProposalSchema,
  biographyReviewSchema,
} from "./biography-contracts.ts";
export type { WatchProviderOption } from "../watch-availability.ts";
export { BIOGRAPHY_RULES_VERSION } from "./biography-contracts.ts";

export const EDITORIAL_STEPS = [
  "Basic Information",
  "Media & Videos",
  "Taxonomy & Classification",
  "Languages & Availability",
  "People & Relationships",
  "Additional Information",
  "Final Review",
] as const;
export const editorialCandidateSchema = z.union([
  gameDetailsCandidateSchema,
  titleDetailsCandidateSchema.refine((source) => source.title.type !== "GAME"),
]);
export type EditorialCandidate = z.infer<typeof editorialCandidateSchema>;
const text = z.string().trim().min(1).max(100_000);
const field = candidateFieldSchema;
const audioCode = z
  .string()
  .max(100)
  .transform((value, ctx) => {
    const code = audioLanguageCode(value);
    if (code) return code;
    ctx.addIssue({ code: "custom", message: "Choose an audio language." });
    return z.NEVER;
  });
const audioCodes = z
  .array(audioCode)
  .max(200)
  .transform((codes) => [...new Set(codes)]);
const countryCodes = z
  .array(
    z
      .string()
      .max(10)
      .transform((value, ctx) => {
        const code = normalizeCountryCode(value);
        if (code) return code;
        ctx.addIssue({ code: "custom", message: "Choose a country." });
        return z.NEVER;
      }),
  )
  .max(250)
  .transform((codes) => [...new Set(codes)]);
export const editorialChangesSchema = z.strictObject({
  title: z
    .strictObject({
      originalTitle: field(z.string().trim().min(1).max(500)).optional(),
      overview: field(text).optional(),
      primaryReleaseDate: field(releaseDateSchema).optional(),
      aliases: field(z.array(aliasCandidateSchema).max(200)).optional(),
      isAnime: field(z.boolean()).optional(),
      certifications: field(z.array(certificationSchema).max(500)).optional(),
      ageRatingOverride: z
        .strictObject({
          bucket: ageRatingBucketSchema,
          certification: z.string().trim().max(30).optional(),
          system: z.string().trim().max(50).optional(),
          country: z
            .string()
            .regex(/^[A-Z]{2}$/)
            .optional(),
          evidence: z.string().trim().max(2000).optional(),
          reason: z.string().trim().max(1000).optional(),
        })
        .optional(),
    })
    .optional(),
  movie: titleCandidateSchema.options[0].shape.metadata
    .extend({
      originalLanguageCode: field(audioCode),
      dubbedLanguageCodes: field(audioCodes),
      productionCountryCodes: field(countryCodes),
    })
    .partial()
    .optional(),
  series: titleCandidateSchema.options[1].shape.metadata
    .extend({
      originalLanguageCode: field(audioCode),
      dubbedLanguageCodes: field(audioCodes),
      originCountryCodes: field(countryCodes),
    })
    .partial()
    .optional(),
  gameMetadata: titleCandidateSchema.options[2].shape.metadata
    .extend({
      primaryLanguageCode: field(audioCode),
      audioLanguageCodes: field(audioCodes).optional(),
    })
    .partial()
    .optional(),
  genres: titleDetailsCandidateSchema.shape.genres.optional(),
  keywords: titleDetailsCandidateSchema.shape.keywords.optional(),
  people: z.array(personCandidateSchema).max(1000).optional(),
  credits: titleDetailsCandidateSchema.shape.credits.optional(),
  companies: titleDetailsCandidateSchema.shape.companies.optional(),
  franchises: titleDetailsCandidateSchema.shape.franchises.optional(),
  seasons: field(z.array(seasonCandidateSchema).max(200)).optional(),
  watchProviders: titleDetailsCandidateSchema.shape.watchProviders.optional(),
  game: gameDetailsCandidateSchema.shape.game
    .pick({
      themes: true,
      platforms: true,
      releaseEvents: true,
      relationships: true,
      completionTime: true,
    })
    .partial()
    .optional(),
  requirements: z
    .array(
      gameSystemRequirementCandidateSchema
        .omit({ provenance: true, originalText: true })
        .extend({
          rawText: z.string().max(65_536),
          source: z.string().trim().min(1).max(200),
        }),
    )
    .max(6)
    .optional(),
});
const personIdentitySelection = z
  .array(
    providerIdentitySchema.refine((identity) => identity.entity === "person"),
  )
  .max(1000)
  .refine(
    (identities) =>
      new Set(
        identities.map(
          (identity) =>
            `${identity.provider}:${identity.entity}:${identity.id}`,
        ),
      ).size === identities.length,
    "Duplicate person identities are not allowed.",
  )
  .optional();
const seasonIdentitySelection = z
  .array(
    providerIdentitySchema.refine((identity) => identity.entity === "season"),
  )
  .max(200)
  .refine(
    (identities) =>
      new Set(
        identities.map(
          (identity) =>
            `${identity.provider}:${identity.entity}:${identity.id}`,
        ),
      ).size === identities.length,
    "Duplicate season identities are not allowed.",
  )
  .optional();
export const editorialEditsSchema = z.strictObject({
  gameChildren: draftGameChildrenSchema.optional(),
  excludedSeasons: seasonIdentitySelection,
  // Array order is editorial rank; explicit empty arrays must remain empty.
  externalFranchises: externalFranchisesSchema.optional(),
  catalogueFranchises: catalogueFranchisesSchema.optional(),
  manualFranchises: manualFranchisesSchema.optional(),
  dismissedFranchiseLeads: z
    .array(z.string().min(1).max(300))
    .max(1000)
    .refine((keys) => new Set(keys).size === keys.length)
    .optional(),
  featuredCrew: personIdentitySelection,
  featuredCast: personIdentitySelection,
  clearedBiographies: personIdentitySelection,
  overviewSelection: z
    .strictObject({
      source: z.enum(["PROVIDER", "AI", "CUSTOM"]),
      operationId: z.uuid().nullable(),
    })
    .refine((value) =>
      value.source === "AI"
        ? value.operationId !== null
        : value.operationId === null,
    )
    .nullable()
    .optional(),
  aiReviews: z
    .array(
      z.strictObject({
        operationId: z.uuid(),
        revision: z.number().int().nonnegative(),
        overview: z.enum(["ACCEPTED", "REJECTED"]).nullable(),
        genres: z
          .array(
            z.strictObject({
              id: z.string().max(150),
              decision: z.enum(["ACCEPTED", "REJECTED"]),
            }),
          )
          .max(30),
        keywords: z
          .array(
            z.strictObject({
              id: z.string().max(150),
              decision: z.enum(["ACCEPTED", "REJECTED"]),
            }),
          )
          .max(30)
          .default([]),
      }),
    )
    .max(100)
    .optional(),
  // Optional for version-1 drafts saved before approved taxonomy selections.
  canonicalTaxonomy: canonicalTaxonomySchema.optional(),
  manualWatchProviders: z
    .array(manualWatchAvailabilitySchema)
    .max(100)
    .optional(),
  customVideos: z
    .array(
      z
        .strictObject({
          platform: z.enum(["YouTube", "Vimeo"]),
          externalKey: z.string().min(1).max(20),
          label: z.string().trim().min(1).max(200),
          type: z.enum(["TRAILER", "TEASER", "GAMEPLAY", "OTHER"]),
        })
        .superRefine((video, ctx) => {
          if (
            !(
              video.platform === "YouTube"
                ? /^[A-Za-z0-9_-]{11}$/
                : /^[1-9]\d{0,11}$/
            ).test(video.externalKey)
          )
            ctx.addIssue({ code: "custom", message: "Invalid video ID." });
        }),
    )
    .max(20)
    .optional(),
  videoLabels: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(200),
        label: z.string().trim().min(1).max(200),
        type: z.enum(["TRAILER", "TEASER", "GAMEPLAY", "OTHER"]),
      }),
    )
    .max(20)
    .optional(),
  canonical: z.strictObject({
    title: z.string().trim().max(500),
    slug: z.string().trim().max(200),
  }),
  changes: editorialChangesSchema,
  selectedMedia: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(4096),
        purpose: mediaPurposeSchema,
      }),
    )
    .max(100),
  excludedArtworkSlots: z
    .array(
      z
        .string()
        .regex(
          /^TMDB:(?:person:[1-9]\d{0,29}:PERSON_IMAGE|season:[1-9]\d{0,29}:POSTER)$/,
        ),
    )
    .max(100)
    .optional(),
  selectedVideos: z.array(z.string().min(1).max(200)).max(20),
  primaryVideoKey: z.string().min(1).max(200).nullable(),
  duplicateResolution: z
    .strictObject({
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      reason: z.string().trim().max(500),
    })
    .nullable(),
  visitedSteps: z.array(z.number().int().min(1).max(8)).max(8),
  completedSteps: z.array(z.number().int().min(1).max(8)).max(8).default([]),
});
export const editorialDocumentSchema = z.strictObject({
  biographies: z.array(biographyProposalSchema).max(1000).optional(),
  biographyReviews: z.array(biographyReviewSchema).max(1000).optional(),
  personDetails: z
    .array(
      z.strictObject({
        person: personCandidateSchema,
        existingPersonId: z.string().min(1).max(100).nullable(),
      }),
    )
    .max(1000)
    .optional(),
  generationWarnings: z
    .array(
      z.strictObject({
        code: z
          .string()
          .regex(/^[A-Z0-9_]+$/)
          .max(100),
        path: z.string().max(200),
      }),
    )
    .max(1000)
    .default([]),
  version: z.literal(1),
  source: editorialCandidateSchema,
  gameSupplement: gameSupplementCandidateSchema.optional(),
  gameClassification: canonicalGameClassificationSchema.optional(),
  gameChild: gameChildInputSchema.optional(),
  relatedGameCandidates: z.array(relatedGameCandidateSchema).max(48).optional(),
  relatedGameReview: z.array(relatedGameReviewSchema).max(24).optional(),
  edits: editorialEditsSchema,
});
export type EditorialChanges = z.infer<typeof editorialChangesSchema>;
export type EditorialEdits = z.infer<typeof editorialEditsSchema>;
export type EditorialDocument = z.infer<typeof editorialDocumentSchema>;

function isDraftObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRetiredArtwork(value: unknown): boolean {
  if (!isDraftObject(value)) return false;
  const image = isDraftObject(value.candidate) ? value.candidate : value;
  return "owner" in image
    ? image.purpose === "LOGO" || image.sourceType === "LOGO"
    : "key" in image && image.purpose === "LOGO";
}

function omitRetiredArtwork(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .filter((entry: unknown) => !isRetiredArtwork(entry))
      .map((entry: unknown) => omitRetiredArtwork(entry));
  }
  if (!isDraftObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === "recommended" && isRetiredArtwork(child)
        ? null
        : omitRetiredArtwork(child),
    ]),
  );
}

/** Older server-held snapshots may contain retired artwork. Keep the stored evidence intact. */
export function readSavedEditorialDocument(data: unknown): EditorialDocument {
  const current = editorialDocumentSchema.safeParse(data);
  if (current.success) return current.data;
  const compatible = editorialDocumentSchema.safeParse(
    omitRetiredArtwork(data),
  );
  if (!compatible.success) throw new EditorialDraftError("UNAVAILABLE");
  return compatible.data;
}

export interface EditorialDraft {
  id: string;
  creatorId: string;
  status: "WORKING" | "READY";
  revision: number;
  currentStep: number;
  createdAt: string;
  updatedAt: string;
  document: EditorialDocument;
  importedTitle?: {
    id: string;
    title: string;
    slug: string;
    deleted?: true;
    published?: true;
  };
}
export interface EditorialDraftSummary {
  id: string;
  title: string;
  type: "GAME" | "MOVIE" | "SERIES";
  status: "WORKING" | "READY";
  revision: number;
  currentStep: number;
  updatedAt: string;
}
export interface EditorialReview {
  errors: ImportValidationIssue[];
  warnings: ImportValidationIssue[];
  missing: string[];
  duplicates: DuplicateCheckResult;
  duplicateFingerprint: string;
  ready: boolean;
}
export const draftIdSchema = z.uuid();
export const draftSaveSchema = z.strictObject({
  id: draftIdSchema,
  revision: z.number().int().nonnegative().max(2_147_483_646),
  currentStep: z.number().int().min(1).max(8),
  edits: editorialEditsSchema,
});
const catalogueId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
export const replaceArtworkRequest = z.strictObject({
  action: z.literal("replaceMedia"),
  id: draftIdSchema,
  key: z.string().min(1).max(4096),
  purpose: z.enum(["POSTER", "HERO_ART", "PERSON_IMAGE"]),
  assetId: catalogueId.nullable(),
  revision: z.int().nonnegative().nullable(),
  selectionId: catalogueId.nullable(),
});
export const rollbackArtworkRequest = z.strictObject({
  action: z.literal("rollbackMedia"),
  id: draftIdSchema,
  assetId: catalogueId,
  versionId: catalogueId,
  currentVersionId: catalogueId,
  revision: z.int().nonnegative(),
  confirmed: z.literal(true),
});
export const editorialRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("draftGameChildren"), id: draftIdSchema }),
  z.strictObject({
    action: z.literal("refreshDraftGameChildren"),
    id: draftIdSchema,
    revision: z.int().nonnegative(),
  }),
  z.strictObject({ action: z.literal("gameImportPlan"), id: draftIdSchema }),
  z.strictObject({
    action: z.literal("classifyGame"),
    id: draftIdSchema,
    revision: z.int().nonnegative(),
    classification: gameImportClassificationSchema,
    reason: z.string().trim().min(3).max(500).optional(),
  }),
  z.strictObject({
    action: z.literal("saveGameChild"),
    id: draftIdSchema,
    revision: z.int().nonnegative(),
    edits: gameChildInputSchema,
  }),
  z.strictObject({
    action: z.literal("reviewGameChild"),
    id: draftIdSchema,
    revision: z.int().nonnegative(),
  }),
  z.strictObject({
    action: z.literal("submitGameChild"),
    id: draftIdSchema,
    revision: z.int().nonnegative(),
  }),
  z.strictObject({
    action: z.literal("discardGameChild"),
    id: draftIdSchema,
    revision: z.int().nonnegative(),
    confirmed: z.literal(true),
  }),
  replaceArtworkRequest,
  rollbackArtworkRequest,
  z.strictObject({
    action: z.literal("mediaHistory"),
    id: draftIdSchema,
    assetId: catalogueId,
  }),
  z.strictObject({ action: z.literal("mediaStatus"), id: draftIdSchema }),
  z.strictObject({
    action: z.literal("retryMedia"),
    id: draftIdSchema,
    operationId: z.uuid({ version: "v4" }),
  }),
  z.strictObject({
    action: z.literal("biographies"),
    id: draftIdSchema,
    revision: z.number().int().nonnegative(),
    identity: providerIdentitySchema
      .refine(
        (identity) =>
          identity.provider === "TMDB" && identity.entity === "person",
      )
      .optional(),
  }),
  z.strictObject({
    action: z.literal("biography"),
    id: draftIdSchema,
    revision: z.number().int().nonnegative(),
    identity: providerIdentitySchema.refine(
      (identity) => identity.entity === "person",
    ),
    decision: z.enum(["ACCEPTED", "REJECTED"]),
  }),
  z.strictObject({
    action: z.literal("person"),
    id: draftIdSchema,
    revision: z.number().int().nonnegative(),
    identity: providerIdentitySchema.refine(
      (identity) =>
        identity.provider === "TMDB" && identity.entity === "person",
    ),
  }),
  draftSaveSchema.extend({ action: z.literal("save") }),
  z.strictObject({
    action: z.literal("review"),
    id: draftIdSchema,
    revision: z.number().int().nonnegative(),
  }),
  z.strictObject({
    action: z.literal("submit"),
    id: draftIdSchema,
    revision: z.number().int().nonnegative().max(2_147_483_646),
  }),
  z.strictObject({
    action: z.literal("discard"),
    id: draftIdSchema,
    revision: z.number().int().nonnegative(),
    confirmed: z.literal(true),
  }),
]);
export const EDITORIAL_ERRORS = {
  GAME_CHILD_REFERENCE_INVALID:
    "Game content contains an unresolved version, add-on or expansion reference.",
  GAME_CHILD_DISCOVERY_UNAVAILABLE:
    "Related provider content could not be loaded. Saved selections are unchanged.",
  GAME_CLASSIFICATION_REQUIRED:
    "Review the game's import classification before submitting.",
  GAME_BUNDLE_UNSUPPORTED: "Commercial bundles cannot be imported.",
  GAME_MOD_UNSUPPORTED: "Unofficial mods cannot be imported.",
  GAME_PARENT_REQUIRED:
    "Select an eligible canonical parent game before continuing.",
  GAME_CHILD_INVALID:
    "Check this game's platforms, requirements or included content.",
  MEDIA_SELECTION_CONFLICT:
    "Artwork changed since this panel was loaded. Refresh and try again.",
  MEDIA_DISCOVERY_UNAVAILABLE:
    "The provider could not verify this image. Try again before queuing it.",
  MEDIA_CANDIDATE_UNAVAILABLE:
    "This image is no longer available for this artwork slot. Search the provider again.",
  MEDIA_ROLLBACK_UNAVAILABLE:
    "This version could not be restored. It may have expired or its stored image may be unavailable.",
  MEDIA_PROCESSOR_UNAVAILABLE:
    "The media processor could not be reached. Check artwork status before trying again.",
  MEDIA_INGESTION_PAUSED:
    "Artwork ingestion is paused. Your saved draft is still available.",
  MEDIA_RETRY_UNAVAILABLE:
    "This artwork operation is no longer eligible for retry.",
  PERSON_UNAVAILABLE:
    "Person details could not be loaded. Your saved draft is safe. Try again.",
  INVALID_INPUT: "Check the highlighted fields. The draft was not changed.",
  AUTH_REQUIRED: "Your session expired. Sign in again before saving.",
  FORBIDDEN: "You do not have permission to manage editorial drafts.",
  NOT_FOUND: "This draft is unavailable or you do not have access to it.",
  IN_USE:
    "Another editor already has an active draft for this provider identity.",
  CONFLICT:
    "This draft changed in another tab or was discarded. Your edits have not been overwritten. Reload the saved version to continue.",
  RATE_LIMITED: "Too many requests. Wait a moment and try again.",
  UNAVAILABLE:
    "The draft could not be saved. Your edits are still on this page. Try again.",
  INVALID_SOURCE: "The provider candidate cannot be used as a draft.",
  NOT_READY: "Check this saved draft again before saving it to the catalogue.",
  IMPORTED: "This draft has already been saved to the catalogue.",
  IMPORT_RELATION_CONFLICT:
    "A selected relationship conflicts with the catalogue. Recheck the selected identities, franchise names and types before submitting again.",
  FRANCHISE_NAME_EXISTS:
    "This franchise name is already in use. Search for it and select the existing record instead.",
  IMPORT_DUPLICATE:
    "This provider identity is already in the catalogue, or another import is in progress. Check for an existing title before retrying.",
} as const;
export class EditorialDraftError extends Error {
  override name = "EditorialDraftError";
  constructor(readonly code: keyof typeof EDITORIAL_ERRORS) {
    super(EDITORIAL_ERRORS[code]);
  }
}
