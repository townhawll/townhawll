import { z } from "zod";
import {
  provenanceSchema,
  releaseDateSchema,
} from "@townhawll/integrations/contracts";
import { gameRelationshipCandidateSchema } from "@townhawll/integrations/game-candidates";
import { providerIdentitySchema } from "@townhawll/integrations/identity";
import {
  catalogueEdit,
  catalogueRevision,
} from "./catalogue-edit-contracts.ts";
import { canonicalIdSchema } from "./contracts.ts";

export const canonicalGameTypeSchema = z.enum([
  "MAIN_GAME",
  "REMAKE",
  "EXPANSION",
  "STANDALONE_EXPANSION",
  "REMASTER",
]);
export const canonicalGameClassificationSchema = z.strictObject({
  destination: z.literal("TITLE"),
  kind: canonicalGameTypeSchema,
});
const core = {
  name: z.string().trim().min(1).max(500),
  description: z.string().trim().min(1).max(12000).nullable().optional(),
  release: releaseDateSchema.nullable().optional(),
};
const ids = z
  .array(canonicalIdSchema)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length);
const version = z.strictObject({
  ...core,
  destination: z.literal("GAME_VERSION"),
  kind: z.enum(["TECHNICAL", "REMASTER", "ENHANCED"]),
  platforms: catalogueEdit.shape.platforms,
  requirements: catalogueEdit.shape.requirements,
});
const edition = z.strictObject({
  ...core,
  destination: z.literal("GAME_EDITION"),
  versionId: canonicalIdSchema.nullable().optional(),
  platformIds: ids.optional(),
  expansionIds: ids.optional(),
  addOnIds: ids.optional(),
});
const addOn = z.strictObject({
  ...core,
  destination: z.literal("GAME_ADD_ON"),
  kind: z.enum(["DLC", "SMALL_EXPANSION", "BONUS_CONTENT"]),
});
export const gameChildInputSchema = z.discriminatedUnion("destination", [
  version,
  edition,
  addOn,
]);
export const gameImportClassificationSchema = z.discriminatedUnion(
  "destination",
  [
    canonicalGameClassificationSchema,
    version.extend({ parentTitleId: canonicalIdSchema.optional() }),
    edition.extend({ parentTitleId: canonicalIdSchema.optional() }),
    addOn.extend({ parentTitleId: canonicalIdSchema.optional() }),
  ],
);
export type GameChildInput = z.infer<typeof gameChildInputSchema>;
export type GameChildDestination = GameChildInput["destination"];
export type GameImportClassification = z.infer<
  typeof gameImportClassificationSchema
>;
export const gameChildReferenceSchema = z.strictObject({
  destination: z.enum(["GAME_VERSION", "GAME_EDITION", "GAME_ADD_ON"]),
  id: canonicalIdSchema,
});
export type GameChildReference = z.infer<typeof gameChildReferenceSchema>;
export const gameChildRevisionSchema = z.strictObject({
  ...gameChildReferenceSchema.shape,
  revision: catalogueRevision,
});

const draftLocalId = z.uuid();
export const draftGameChildSchema = z.strictObject({
  localId: draftLocalId,
  candidateId: canonicalIdSchema.optional(),
  classificationReason: z.string().trim().min(3).max(500).optional(),
  content: gameChildInputSchema,
  versionLocalId: draftLocalId.optional(),
  addOnLocalIds: z.array(draftLocalId).max(100).default([]),
});
export const draftGameChildrenSchema = z.array(draftGameChildSchema).max(24);
export type DraftGameChild = z.infer<typeof draftGameChildSchema>;

const relatedEvidence = z.array(gameRelationshipCandidateSchema).max(20);
const classificationDestination = z.enum([
  "TITLE",
  "GAME_VERSION",
  "GAME_EDITION",
  "GAME_ADD_ON",
]);
const relatedGameReviewReason = z.enum([
  "POSSIBLE_COMMERCIAL_PRODUCT",
  "CONFLICTING_PARENT",
  "CONFLICTING_EVIDENCE",
  "EXPANSION_SCOPE",
  "INSUFFICIENT_EVIDENCE",
  "PARENT_EVIDENCE_REQUIRED",
]);
export type RelatedGameReviewReason = z.infer<typeof relatedGameReviewReason>;
export const relatedGameReviewSchema = z.strictObject({
  identity: providerIdentitySchema,
  name: z.string(),
  providerCategory: z.string(),
  reason: relatedGameReviewReason,
  destinations: z.array(classificationDestination),
  evidence: relatedEvidence,
  candidateId: canonicalIdSchema.optional(),
});
export type RelatedGameReview = z.infer<typeof relatedGameReviewSchema>;

export const relatedGameCandidateSchema = z.strictObject({
  id: canonicalIdSchema,
  proposed: gameChildInputSchema,
  destinations: z
    .array(gameChildReferenceSchema.shape.destination)
    .min(1)
    .max(3),
  claims: z.array(provenanceSchema).min(1).max(16),
  requiresClassification: z.boolean(),
  providerCategory: z.string().nullable(),
  evidence: z.array(z.string()).max(20),
  relationshipEvidence: relatedEvidence.optional(),
  reviewOnly: z.boolean().optional(),
  versionCandidateId: canonicalIdSchema.optional(),
});
export type RelatedGameCandidate = z.infer<typeof relatedGameCandidateSchema>;
