import { z } from "zod";

export const groqErrorCodeSchema = z.enum([
  "CONFIGURATION",
  "INVALID_REQUEST",
  "AUTHENTICATION",
  "FORBIDDEN",
  "RATE_LIMIT",
  "UNAVAILABLE",
  "NETWORK",
  "TIMEOUT",
  "CANCELLED",
  "INVALID_JSON",
  "INVALID_RESPONSE",
  "SCHEMA_INVALID",
  "TRUNCATED",
  "RESPONSE_TOO_LARGE",
  "RECEIPT_UNAVAILABLE",
  "NO_ELIGIBLE_CREDENTIAL",
  "ROUTING_UNAVAILABLE",
  "ATTEMPT_LIMIT",
]);
export type GroqErrorCode = z.infer<typeof groqErrorCodeSchema>;
const count = z.number().int().min(0).max(2_147_483_647).nullable();
export const groqUsageSchema = z.strictObject({
  inputTokens: count,
  outputTokens: count,
  totalTokens: count,
  reasoningTokens: count,
  cachedInputTokens: count,
});
export type GroqUsage = z.infer<typeof groqUsageSchema>;
export function unknownGroqUsage(): GroqUsage {
  return {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    reasoningTokens: null,
    cachedInputTokens: null,
  };
}
export const groqCooldownSchema = z.strictObject({
  scope: z.enum(["CREDENTIAL", "ORGANIZATION", "PROJECT"]),
  until: z.iso.datetime(),
  resetRequestsAt: z.iso.datetime().nullable(),
  resetTokensAt: z.iso.datetime().nullable(),
});
export type GroqCooldown = z.infer<typeof groqCooldownSchema>;
export const groqAttemptStartSchema = z.strictObject({
  id: z.uuid(),
  sequence: z.number().int().min(1).max(5),
  provider: z.literal("GROQ"),
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,127}$/),
  credentialId: z.string().regex(/^(?!gsk_)[a-z][a-z0-9_-]{0,47}$/),
  organizationId: z.string().regex(/^(?!gsk_)[a-z][a-z0-9_-]{0,47}$/),
  projectId: z
    .string()
    .regex(/^(?!gsk_)[a-z][a-z0-9_-]{0,47}$/)
    .nullable(),
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  startedAt: z.iso.datetime(),
});
export const groqAttemptReceiptSchema = groqAttemptStartSchema
  .extend({
    finishedAt: z.iso.datetime(),
    durationMs: z.number().int().min(0).max(2_147_483_647),
    status: z.enum(["SUCCEEDED", "FAILED"]),
    errorCode: groqErrorCodeSchema.nullable(),
    retryable: z.boolean(),
    retryAfterMs: z.number().nonnegative().max(2_147_483_647).nullable(),
    httpStatus: z.number().int().min(100).max(599).nullable(),
    providerRequestId: z
      .string()
      .regex(/^[A-Za-z0-9_.:-]{1,128}$/)
      .nullable(),
    outcomeUncertain: z.boolean(),
    usage: groqUsageSchema,
    cooldown: groqCooldownSchema.nullable(),
  })
  .superRefine((r, ctx) => {
    if (
      (r.status === "SUCCEEDED") !== (r.errorCode === null) ||
      Date.parse(r.finishedAt) < Date.parse(r.startedAt)
    )
      ctx.addIssue({ code: "custom", message: "Inconsistent receipt." });
  });
export type GroqAttemptStart = z.infer<typeof groqAttemptStartSchema>;
export type GroqAttemptReceipt = z.infer<typeof groqAttemptReceiptSchema>;
export class GroqError extends Error {
  override name = "GroqError";
  constructor(
    readonly code: GroqErrorCode,
    readonly retryable = false,
    readonly retryAfterMs: number | null = null,
    readonly receipt: GroqAttemptReceipt | null = null,
  ) {
    super(`Groq request failed (${code}).`);
  }
}

/** Missing prices or incomplete usage yield unknown. Reasoning is included in output. */
export function estimateGroqCost(
  usage: GroqUsage,
  prices:
    | {
        inputPerMillionUsd: number;
        outputPerMillionUsd: number;
        cachedInputPerMillionUsd?: number | undefined;
      }
    | undefined,
): number | null {
  if (!prices || usage.inputTokens === null || usage.outputTokens === null)
    return null;
  const cachedRate =
    prices.cachedInputPerMillionUsd ?? prices.inputPerMillionUsd;
  if (
    cachedRate !== prices.inputPerMillionUsd &&
    usage.cachedInputTokens === null
  )
    return null;
  const cached = usage.cachedInputTokens ?? 0;
  if (cached > usage.inputTokens) return null;
  return (
    ((usage.inputTokens - cached) * prices.inputPerMillionUsd +
      cached * cachedRate +
      usage.outputTokens * prices.outputPerMillionUsd) /
    1_000_000
  );
}
