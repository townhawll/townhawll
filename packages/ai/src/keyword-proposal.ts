import { z } from "zod";
import { providerIdentitySchema } from "@townhawll/integrations/identity";

// Loose strings let the server withhold individual malformed items.
// The provider still returns a strict, bounded structural envelope.
export const keywordResponseSchema = z.strictObject({
  version: z.literal(1),
  suggestions: z
    .array(
      z.strictObject({
        id: z.string(),
        rationale: z.string(),
        basis: z.string(),
        prominence: z.string(),
        evidenceIds: z.array(z.string()),
        spoilerRisk: z.boolean(),
      }),
    )
    .max(30),
});
export const keywordEvidenceSchema = z.strictObject({
  id: z.string().min(1).max(200),
  sourceId: z.string().min(1).max(200),
  kind: z.enum(["DESCRIPTION", "STRUCTURE"]),
  excerpt: z.string().min(1).max(500),
});
export const keywordSuggestionSchema = z.strictObject({
  id: z
    .string()
    .regex(/^keywords:[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(150),
  rationale: z.string().trim().min(1).max(300),
  basis: z.enum(["DIRECT", "INTERPRETATION"]),
  prominence: z.enum(["DEFINING", "SUPPORTING"]),
  evidence: z.array(keywordEvidenceSchema).min(1).max(4),
  warnings: z.array(z.string().max(300)).max(4),
});
export const keywordProposalSchema = z.strictObject({
  version: z.literal(1),
  mode: z.literal("SOURCE_SUPPORTED"),
  identity: providerIdentitySchema,
  suggestions: z.array(keywordSuggestionSchema).max(30),
  diagnostics: z
    .array(
      z.strictObject({
        id: z.string().max(150).nullable(),
        code: z.enum([
          "INVALID_ITEM",
          "UNAVAILABLE",
          "DUPLICATE",
          "INVALID_EVIDENCE",
          // Historical diagnostics remain readable; current validation does not emit these.
          "INSUFFICIENT_SUPPORT",
          "SPOILER",
          "REDUNDANT",
          "LIMIT",
        ]),
      }),
    )
    .max(30),
});
export type KeywordProposal = z.infer<typeof keywordProposalSchema>;
export type KeywordSuggestion = z.infer<typeof keywordSuggestionSchema>;
