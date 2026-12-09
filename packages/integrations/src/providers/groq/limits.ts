import { z } from "zod";
import type { GroqCredentialMetadata } from "@townhawll/config/groq-env";
import type { GroqCooldown } from "./contracts.ts";

export type LimitHeaders = {
  remainingRequests: string | null;
  remainingTokens: string | null;
  resetRequests: string | null;
  resetTokens: string | null;
};
/** Groq reset headers use durations such as 2m59.56s, not Unix timestamps. */
export function groqResetMilliseconds(value: string | null): number | null {
  if (!value || !/^(?:\d+(?:\.\d+)?(?:ms|d|h|m|s))+$/.test(value)) return null;
  let result = 0;
  for (const part of value.matchAll(/(\d+(?:\.\d+)?)(ms|d|h|m|s)/g)) {
    const factor = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 }[
      part[2]!
    ];
    result += Number(part[1]) * factor!;
  }
  return Number.isFinite(result) && result <= 30 * 86400000
    ? Math.ceil(result)
    : null;
}
const errorSchema = z.object({
  error: z.object({ message: z.string().max(12000).optional() }),
});
export function groqFailureCooldown(
  status: number,
  retryAfterMs: number | null,
  headers: LimitHeaders,
  credential: GroqCredentialMetadata,
  errorBody: unknown,
  now = Date.now(),
): GroqCooldown | null {
  const requestReset = groqResetMilliseconds(headers.resetRequests),
    tokenReset = groqResetMilliseconds(headers.resetTokens);
  const resetRequestsAt =
    requestReset === null ? null : new Date(now + requestReset).toISOString();
  const resetTokensAt =
    tokenReset === null ? null : new Date(now + tokenReset).toISOString();
  if (status === 401 || status === 403)
    return {
      scope: "CREDENTIAL",
      until: new Date(now + 300000).toISOString(),
      resetRequestsAt: null,
      resetTokensAt: null,
    };
  if (status !== 429) return null;
  const parsed = errorSchema.safeParse(errorBody),
    message = parsed.success ? (parsed.data.error.message ?? "") : "";
  // Require the configured project identifier and an explicit project-limit statement.
  // Absent/unrecognized evidence falls back to the shared organization ceiling.
  const projectLimit =
    !!credential.projectId &&
    message.includes(credential.projectId) &&
    /\bproject\b.{0,100}\b(?:rate limit|quota|limit exceeded|limit reached)\b|\b(?:rate limit|quota|limit exceeded|limit reached)\b.{0,100}\bproject\b/i.test(
      message,
    ) &&
    !/\borganization\b|\borg(?:anization)?[- ]level\b/i.test(message);
  const exhaustedResets = [
    headers.remainingRequests === "0" ? requestReset : null,
    headers.remainingTokens === "0" ? tokenReset : null,
  ].filter((v): v is number => v !== null);
  const duration = Math.max(retryAfterMs ?? 0, ...exhaustedResets, 1000);
  return {
    scope: projectLimit ? "PROJECT" : "ORGANIZATION",
    resetRequestsAt,
    resetTokensAt,
    until: new Date(
      now +
        (retryAfterMs === null && !exhaustedResets.length ? 60000 : duration),
    ).toISOString(),
  };
}
