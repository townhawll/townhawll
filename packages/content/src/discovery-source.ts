import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { canonicalIdSchema } from "./contracts.ts";
import {
  CatalogueDiscoveryError,
  discoverySummarySchema,
  type DiscoverySummary,
} from "./discovery-contracts.ts";

const payloadSchema = z.strictObject({
  actorId: canonicalIdSchema,
  expiresAt: z.number().int().positive(),
  summary: discoverySummarySchema,
});
const LIFETIME_MS = 15 * 60 * 1000;

/** Short-lived, actor-bound source evidence, NOT an auth session, draft or approval. */
export function createDiscoverySource(secret: () => string, now: () => number) {
  function signature(body: string): Buffer {
    const key = secret();
    if (key.length < 32)
      throw new Error("Invalid discovery signing configuration.");
    return createHmac("sha256", key)
      .update(`townhawll:provider-summary:v1:${body}`)
      .digest();
  }
  return {
    issue(summary: DiscoverySummary, actorId: string): string {
      const body = Buffer.from(
        JSON.stringify(
          payloadSchema.parse({
            actorId,
            expiresAt: now() + LIFETIME_MS,
            summary,
          }),
        ),
      ).toString("base64url");
      return `${body}.${signature(body).toString("base64url")}`;
    },
    verify(source: string, actorId: string): DiscoverySummary {
      const [body, mac, extra] = source.split(".");
      if (
        source.length > 24000 ||
        !body ||
        !mac ||
        extra ||
        !/^[A-Za-z0-9_-]+$/.test(body) ||
        !/^[A-Za-z0-9_-]{43}$/.test(mac)
      )
        throw new CatalogueDiscoveryError("SOURCE_EXPIRED");
      if (!timingSafeEqual(signature(body), Buffer.from(mac, "base64url")))
        throw new CatalogueDiscoveryError("SOURCE_EXPIRED");
      try {
        const value = payloadSchema.parse(
          JSON.parse(Buffer.from(body, "base64url").toString("utf8")),
        );
        if (value.actorId !== actorId || value.expiresAt <= now())
          throw new Error();
        return value.summary;
      } catch {
        throw new CatalogueDiscoveryError("SOURCE_EXPIRED");
      }
    },
  };
}
