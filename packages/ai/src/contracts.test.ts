import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  enrichmentRequestSchema,
  legalEnrichmentTransition,
} from "./contracts.ts";
import { fingerprint, outputSchemaFingerprint } from "./fingerprints.ts";
describe("enrichment contracts", () => {
  it("keeps fingerprints deterministic, exact and configuration/schema sensitive", () => {
    expect(fingerprint({ b: 2, a: 1 })).toBe(fingerprint({ a: 1, b: 2 }));
    expect(fingerprint({ id: "TMDB:movie:123" })).not.toBe(
      fingerprint({ id: "TMDB:series:123" }),
    );
    expect(outputSchemaFingerprint(z.strictObject({ a: z.string() }))).not.toBe(
      outputSchemaFingerprint(z.strictObject({ a: z.number() })),
    );
    expect(() => fingerprint({ bad: undefined })).toThrow();
  });
  it("validates bounded requests and rejects unrelated secrets or unsupported task types", () => {
    const input = {
      draftId: randomUUID(),
      revision: 0,
      task: "KEYWORDS",
      idempotencyKey: randomUUID(),
    };
    expect(enrichmentRequestSchema.safeParse(input).success).toBe(true);
    expect(
      enrichmentRequestSchema.safeParse({ ...input, apiKey: "private" })
        .success,
    ).toBe(false);
    expect(
      enrichmentRequestSchema.safeParse({ ...input, task: "ANIME" }).success,
    ).toBe(false);
  });
  it("permits execution transitions but never resurrects terminal operations", () => {
    expect(legalEnrichmentTransition("PENDING", "RUNNING")).toBe(true);
    expect(legalEnrichmentTransition("RUNNING", "COMPLETED")).toBe(true);
    for (const terminal of ["COMPLETED", "CANCELLED", "FAILED"] as const)
      expect(legalEnrichmentTransition(terminal, "RUNNING")).toBe(false);
  });
});
