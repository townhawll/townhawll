import { z } from "zod";
import { providerIdentitySchema } from "@townhawll/integrations/identity";
import { groqErrorCodeSchema } from "@townhawll/integrations/groq-contracts";

export const enrichmentTaskSchema = z.enum([
  "OVERVIEW_GENRES",
  "KEYWORDS",
  "FRANCHISE_DISCOVERY",
  "BIOGRAPHY_RESEARCH",
]);
export const enrichmentStatusSchema = z.enum([
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);
export type EnrichmentTask = z.infer<typeof enrichmentTaskSchema>;
export type EnrichmentStatus = z.infer<typeof enrichmentStatusSchema>;
export const enrichmentMessageSchema = z.strictObject({
  version: z.literal(1),
  operationId: z.uuid(),
});
export type EnrichmentMessage = z.infer<typeof enrichmentMessageSchema>;
export const versionLabel = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/);
export const enrichmentRequestSchema = z.strictObject({
  draftId: z.uuid(),
  revision: z.number().int().nonnegative(),
  task: enrichmentTaskSchema,
  personIdentity: providerIdentitySchema.optional(),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
});
export const executionLeaseSchema = z.strictObject({
  operationId: z.uuid(),
  token: z.uuid(),
  epoch: z.number().int().min(1),
});
export type ExecutionLease = z.infer<typeof executionLeaseSchema>;
export const operationErrorCodeSchema = z.enum([
  ...groqErrorCodeSchema.options,
  "STALE_INPUT",
  "DRAFT_DISCARDED",
  "UNCERTAIN_EXECUTION",
  "DISPATCH_EXHAUSTED",
  "DELIVERY_EXHAUSTED",
]);
export const operationFailureSchema = z.strictObject({
  code: operationErrorCodeSchema,
  retryable: z.boolean(),
  retryAfterMs: z
    .number()
    .int()
    .min(0)
    .max(2_147_483_647)
    .nullable()
    .default(null),
});
const messages = {
  FORBIDDEN: "You do not have permission for this enrichment operation.",
  NOT_FOUND: "The enrichment operation or draft is unavailable.",
  INVALID_INPUT: "The enrichment input or output contract is invalid.",
  CONFLICT:
    "The operation, draft revision or idempotency key conflicts with current state.",
  ACTIVE_OPERATION:
    "An equivalent enrichment operation is already pending or running.",
  LEASE_LOST:
    "The execution lease is no longer valid. Do not send another provider request.",
  RECEIPT_CONFLICT: "The provider receipt conflicts with the stored attempt.",
  RATE_LIMITED: "Too many enrichment requests. Try again later.",
  UNAVAILABLE: "The enrichment operation could not be completed.",
} as const;
export class EnrichmentError extends Error {
  override name = "EnrichmentError";
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
  }
}
export function legalEnrichmentTransition(
  before: EnrichmentStatus,
  after: EnrichmentStatus,
) {
  return (
    (before === "PENDING" &&
      ["RUNNING", "FAILED", "CANCELLED"].includes(after)) ||
    (before === "RUNNING" &&
      ["COMPLETED", "FAILED", "CANCELLED"].includes(after))
  );
}
