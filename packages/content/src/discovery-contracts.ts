import { z } from "zod";
import {
  candidateFieldSchema,
  provenanceSchema,
  releaseDateSchema,
  sourceUrlSchema,
} from "@townhawll/integrations/contracts";
import type { GameDetailsCandidate } from "@townhawll/integrations/game-candidates";
import type { TitleDetailsCandidate } from "@townhawll/integrations/catalogue-candidates";
import type { GameSupplementCandidate } from "@townhawll/integrations/game-supplements";
import {
  importIdentitySchema,
  type DuplicateCheckResult,
  type ImportValidationIssue,
} from "./contracts.ts";

export const discoveryTypeSchema = z.enum(["GAME", "MOVIE", "SERIES"]);
export type DiscoveryType = z.infer<typeof discoveryTypeSchema>;
export const discoverySummarySchema = z
  .strictObject({
    identity: importIdentitySchema,
    type: discoveryTypeSchema,
    title: z.string().trim().min(1).max(500),
    originalTitle: z.string().trim().min(1).max(500).nullable(),
    description: z.string().max(1200).nullable(),
    releaseDate: candidateFieldSchema(releaseDateSchema),
    thumbnailUrl: sourceUrlSchema.nullable(),
    gameCategory: z.string().max(50).nullable(),
    provenance: provenanceSchema,
  })
  .superRefine((value, ctx) => {
    const expected =
      value.type === "GAME"
        ? "game"
        : value.type === "MOVIE"
          ? "movie"
          : "series";
    if (
      value.identity.entity !== expected ||
      value.provenance.identity.provider !== value.identity.provider ||
      value.provenance.identity.entity !== expected ||
      value.provenance.identity.id !== value.identity.id
    )
      ctx.addIssue({ code: "custom", message: "Summary identity mismatch." });
  });
export type DiscoverySummary = z.infer<typeof discoverySummarySchema>;
export interface DiscoveryResult {
  summary: DiscoverySummary;
  source: string;
}
const query = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !/["\\;\p{Cc}]/u.test(value));
const providerId = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .refine((value) => Number(value) <= 2_147_483_647);
export const discoverySearchSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("query"),
    type: discoveryTypeSchema,
    query,
    page: z.number().int().min(1).max(500).default(1),
  }),
  z.strictObject({
    mode: z.literal("id"),
    type: discoveryTypeSchema,
    id: providerId,
  }),
]);
export type DiscoverySearch = z.input<typeof discoverySearchSchema>;
export interface DiscoverySearchPage {
  results: DiscoveryResult[];
  nextPage: number | null;
  page: number;
}
export interface QuickPreview {
  workingDraft?: { id: string };
  summary: DiscoverySummary;
  duplicates: DuplicateCheckResult;
  checkedAt: string;
}
export type GenerateCandidateResult =
  | { status: "draft"; draftId: string; reused: boolean }
  | { status: "blocked"; preview: QuickPreview }
  | { status: "generated"; handoff: EditorialCandidateHandoff };

/** Transport only: not approved, not a durable draft, never a Prisma write input. */
export interface EditorialCandidateHandoff {
  duplicateResolution?: { fingerprint: string; reason: string };
  version: 1;
  kind: "UNSAVED_EDITORIAL_CANDIDATE";
  generatedAt: string;
  candidate: TitleDetailsCandidate | GameDetailsCandidate;
  gameSupplement?: GameSupplementCandidate;
  validation: {
    errors: ImportValidationIssue[];
    warnings: ImportValidationIssue[];
    missing: string[];
  };
  duplicates: DuplicateCheckResult;
}
export const discoveryRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("search"), input: discoverySearchSchema }),
  z.strictObject({
    action: z.literal("check"),
    source: z.string().min(1).max(24000),
  }),
  z.strictObject({
    action: z.literal("generate"),
    source: z.string().min(1).max(24000),
    distinctTitle: z
      .strictObject({
        titleIds: z
          .array(z.string().regex(/^[A-Za-z0-9_-]{1,128}$/))
          .min(1)
          .max(100),
        reason: z.string().trim().min(15).max(500),
      })
      .optional(),
  }),
]);
export const DISCOVERY_ERRORS = {
  INVALID_INPUT: "Check the search query, provider ID or page number.",
  SOURCE_EXPIRED: "This search result expired. Search again before continuing.",
  AUTH_REQUIRED: "Your session expired. Sign in again.",
  FORBIDDEN: "You do not have permission to import content.",
  RATE_LIMITED: "Too many requests. Wait a moment and try again.",
  NOT_FOUND: "No provider record was found for that ID.",
  PROVIDER_UNAVAILABLE: "The provider is unavailable. Please try again.",
  CHECK_FAILED: "The catalogue check failed. Retry before continuing.",
  DUPLICATE:
    "An existing or possible catalogue match requires review. No candidate was generated.",
  CANCELLED: "The request was cancelled.",
  UNEXPECTED: "The request could not be completed. Please try again.",
} as const;
export type DiscoveryErrorCode = keyof typeof DISCOVERY_ERRORS;
export class CatalogueDiscoveryError extends Error {
  override name = "CatalogueDiscoveryError";
  constructor(readonly code: DiscoveryErrorCode) {
    super(DISCOVERY_ERRORS[code]);
  }
}
export type DiscoveryResponse<T> =
  | { ok: true; data: T }
  | { ok: false; code: DiscoveryErrorCode; error: string; requestId?: string };
export type DistinctTitleDecision = NonNullable<
  Extract<
    z.infer<typeof discoveryRequestSchema>,
    { action: "generate" }
  >["distinctTitle"]
>;
