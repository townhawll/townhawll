// Synthetic database-shaped bootstrap vocabulary for pure tests; never imported by runtime code.
import { GENRES, DISCOVERY_KEYWORDS } from "./bootstrap.ts";
import type { TaxonomySnapshot } from "./index.ts";
export const bootstrapSnapshot: TaxonomySnapshot = {
  version: "a".repeat(64),
  terms: [...GENRES, ...DISCOVERY_KEYWORDS].map((t) => ({
    ...t,
    databaseId: "fixture_" + t.slug,
    revision: 0,
    status: "ACTIVE",
    mergedIntoId: null,
    condition: "condition" in t ? t.condition : null,
  })),
};
