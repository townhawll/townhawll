import { z } from "zod";
import { providerIdentitySchema } from "@townhawll/integrations/identity";
import { provenanceSchema } from "@townhawll/integrations/contracts";
export const BIOGRAPHY_RULES_VERSION = 6;

export const biographyResultSchema = z.strictObject({
  version: z.literal(1),
  rulesVersion: z.number().int().min(1).max(BIOGRAPHY_RULES_VERSION).optional(),
  identity: providerIdentitySchema.refine(
    (identity) => identity.entity === "person",
  ),
  method: z.enum([
    "MANUAL",
    "CATALOGUE",
    "SOURCE_PRESERVED",
    "DETERMINISTIC_EXTRACT",
    "CREDIT_BASED_FALLBACK",
    "UNAVAILABLE",
  ]),
  quality: z.enum(["GOOD", "SHORT", "NEEDS_REVIEW", "UNAVAILABLE", "REUSED"]),
  completeness: z.enum([
    "PROFESSIONAL_BIOGRAPHY",
    "SHORT_INTRODUCTION",
    "INSUFFICIENT_INFORMATION",
  ]),
  text: z.string().trim().min(1).max(100000).nullable(),
  canonicalPersonId: z.string().max(100).nullable(),
  provenance: provenanceSchema,
  evidence: z
    .array(
      z.strictObject({
        kind: z.enum([
          "PROVIDER_BIOGRAPHY",
          "CAREER_CREDIT",
          "CURRENT_TITLE_CREDIT",
          "CATALOGUE",
        ]),
        excerpt: z.string().max(4000),
        titleIdentity: providerIdentitySchema.optional(),
      }),
    )
    .max(12),
  warnings: z.array(z.string().max(500)).max(12),
});
export const biographyProposalSchema = biographyResultSchema.extend({
  id: z.uuid(),
});
export const biographyReviewSchema = z.strictObject({
  identity: providerIdentitySchema.refine(
    (identity) => identity.entity === "person",
  ),
  proposalId: z.uuid().nullable(),
  decision: z.enum(["ACCEPTED", "REJECTED"]),
  method: biographyResultSchema.shape.method,
  text: z.string().max(100000).nullable(),
});
export type BiographyResult = z.infer<typeof biographyResultSchema>;
export type BiographyProposal = z.infer<typeof biographyProposalSchema>;
