import { createHash } from "node:crypto";
import { z } from "zod";
import { EnrichmentError } from "./contracts.ts";

export function canonicalJson(value: unknown): string {
  function normalize(v: unknown, depth: number): unknown {
    if (depth > 48) throw new EnrichmentError("INVALID_INPUT");
    if (v === null || typeof v === "string" || typeof v === "boolean") return v;
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (Array.isArray(v)) return v.map((item) => normalize(item, depth + 1));
    if (
      v &&
      typeof v === "object" &&
      Object.getPrototypeOf(v) === Object.prototype
    )
      return Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, item]) => [key, normalize(item, depth + 1)]),
      );
    throw new EnrichmentError("INVALID_INPUT");
  }
  return JSON.stringify(normalize(value, 0));
}
export const fingerprint = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");
export function outputSchemaFingerprint(schema: z.ZodType) {
  try {
    return fingerprint(
      z.toJSONSchema(schema, { target: "draft-7", io: "output" }),
    );
  } catch {
    throw new EnrichmentError("INVALID_INPUT");
  }
}
export function contractSchemaFingerprint(contract: {
  schema: z.ZodType;
  proposalSchema?: z.ZodType;
}) {
  const response = outputSchemaFingerprint(contract.schema);
  return contract.proposalSchema
    ? fingerprint({
        response,
        proposal: outputSchemaFingerprint(contract.proposalSchema),
      })
    : response;
}
