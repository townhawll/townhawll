import { z } from "zod";
import type {
  FranchiseSpinOff,
  FranchiseSuggestion,
} from "./franchise-proposal.ts";
import type { KeywordProposal } from "./keyword-proposal.ts";
export const editorialTaskSchema = z.enum([
  "OVERVIEW_GENRES",
  "KEYWORDS",
  "FRANCHISE_DISCOVERY",
]);
export type EditorialTask = z.infer<typeof editorialTaskSchema>;

const references = z.array(z.string().min(1).max(200)).max(12);
export const titleProposalSchema = z.strictObject({
  version: z.literal(1),
  overview: z.strictObject({
    status: z.enum(["PROPOSED", "REVIEW_NEEDED", "INSUFFICIENT_INFORMATION"]),
    text: z.string().trim().max(1100).nullable(),
    evidenceIds: references,
    diagnostics: z.array(z.string().trim().min(1).max(300)).max(8),
  }),
  genres: z.strictObject({
    suggestions: z
      .array(
        z.strictObject({
          id: z.string().max(150),
          rationale: z.string().trim().min(1).max(300),
          evidenceIds: references,
        }),
      )
      .max(30),
    diagnostics: z.array(z.string().trim().min(1).max(300)).max(8),
  }),
});
export type TitleProposal = z.infer<typeof titleProposalSchema>;
export const editorialAiRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("generate"),
    task: editorialTaskSchema.default("OVERVIEW_GENRES"),
    draftId: z.uuid(),
    revision: z.number().int().nonnegative(),
    idempotencyKey: z.uuid(),
    regenerate: z.boolean().default(false),
  }),
  z.strictObject({
    action: z.literal("status"),
    draftId: z.uuid(),
    task: editorialTaskSchema.default("OVERVIEW_GENRES"),
  }),
  z.strictObject({
    action: z.literal("decide"),
    task: editorialTaskSchema.default("OVERVIEW_GENRES"),
    draftId: z.uuid(),
    revision: z.number().int().nonnegative(),
    operationId: z.uuid(),
    field: z.enum(["overview", "genre", "keyword"]),
    genreId: z.string().max(150).optional(),
    keywordId: z.string().max(150).optional(),
    decision: z.enum(["ACCEPTED", "REJECTED"]),
    replaceOverview: z.boolean().default(false),
  }),
]);
export type EditorialAiRequest = z.input<typeof editorialAiRequestSchema>;
export interface EditorialAiState {
  operationId: string;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
  actionable: boolean;
  stale: boolean;
  error: string | null;
  proposal: TitleProposal | null;
  franchiseSuggestions?: FranchiseSuggestion[];
  franchiseSpinOffs?: FranchiseSpinOff[];
  franchiseNames?: string[];
  dispatchStatus?: "PENDING" | "CLAIMED" | "PUBLISHED";
  keywordProposal?: KeywordProposal | null;
}
