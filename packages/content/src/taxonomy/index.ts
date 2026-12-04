import { z } from "zod";
import type { Provenance } from "@townhawll/integrations/contracts";
import type { ProviderIdentity } from "@townhawll/integrations/identity";
export type TaxonomyMediaType = "MOVIE" | "SERIES" | "GAME";
export const KEYWORD_GROUPS = [
  { id: "THEME", name: "Themes & Story Concepts" },
  { id: "SETTING_WORLD", name: "Worlds & Settings" },
  { id: "TONE_MOOD", name: "Mood & Experience" },
  { id: "SCREEN_FORMAT", name: "Screen Formats, Subgenres & Concepts" },
  { id: "GAME_GAMEPLAY", name: "Gameplay & Game Structure" },
] as const;
export type KeywordGroup = (typeof KEYWORD_GROUPS)[number]["id"];
export type GenreId = `genres:${string}`;
export type DiscoveryKeywordId = `keywords:${string}`;
export interface TaxonomyTerm {
  readonly id: string;
  readonly databaseId: string;
  readonly slug: string;
  readonly name: string;
  readonly definition: string | null;
  readonly group: KeywordGroup | null;
  readonly mediaTypes: readonly TaxonomyMediaType[];
  readonly aliases: readonly string[];
  readonly condition: "ADMIN_ANIME_AND_SOURCE" | null;
  readonly status: "ACTIVE" | "RETIRED" | "UNREVIEWED";
  readonly revision: number;
  readonly mergedIntoId: string | null;
}
export interface TaxonomySnapshot {
  readonly version: string;
  readonly terms: readonly TaxonomyTerm[];
}
export interface GenerationTaxonomySnapshot {
  readonly version: string;
  readonly terms: readonly Omit<TaxonomyTerm, "databaseId" | "mergedIntoId">[];
}
export function generationTaxonomySnapshot(
  snapshot: TaxonomySnapshot,
  type: TaxonomyMediaType,
  adminConfirmedAnime = false,
): GenerationTaxonomySnapshot {
  return Object.freeze({
    version: snapshot.version,
    terms: Object.freeze(
      snapshot.terms
        .filter(
          (t) =>
            t.status === "ACTIVE" &&
            !isExcludedKeyword(t.id) &&
            t.mediaTypes.includes(type) &&
            (!t.condition || adminConfirmedAnime),
        )
        .map((t) =>
          Object.freeze({
            id: t.id,
            slug: t.slug,
            name: t.name,
            definition: t.definition,
            group: t.group,
            mediaTypes: Object.freeze([...t.mediaTypes]),
            aliases: Object.freeze([...t.aliases]),
            condition: t.condition,
            status: t.status,
            revision: t.revision,
          }),
        ),
    ),
  });
}
export const taxonomySnapshotSchema = z.strictObject({
  version: z.string().regex(/^[a-f0-9]{64}$/),
  terms: z
    .array(
      z.strictObject({
        id: z.string().max(150),
        databaseId: z.string().max(128),
        slug: z.string().max(140),
        name: z.string().max(100),
        definition: z.string().max(4000).nullable(),
        group: z.enum(KEYWORD_GROUPS.map((g) => g.id)).nullable(),
        mediaTypes: z.array(z.enum(["MOVIE", "SERIES", "GAME"])).max(3),
        aliases: z.array(z.string().max(100)).max(20),
        condition: z.literal("ADMIN_ANIME_AND_SOURCE").nullable(),
        status: z.enum(["ACTIVE", "RETIRED", "UNREVIEWED"]),
        revision: z.number().int().nonnegative(),
        mergedIntoId: z.string().nullable(),
      }),
    )
    .max(20000),
});
export const EMPTY_TAXONOMY: TaxonomySnapshot = {
  version: "unavailable",
  terms: [],
};
// Structural identities keep historical drafts readable. Approval is checked against PostgreSQL.
export const genreIdSchema = z
  .string()
  .regex(/^genres:[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(150) as z.ZodType<GenreId>;
export const discoveryKeywordIdSchema = z
  .string()
  .regex(/^keywords:[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(150) as z.ZodType<DiscoveryKeywordId>;
export const isExcludedKeyword = (id: string) =>
  ["keywords:betrayal", "keywords:class-conflict"].includes(id);

const unique = (values: readonly string[]) =>
  new Set(values).size === values.length;
const evidenceUrl = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Use an absolute HTTPS source URL without credentials.");
export const canonicalTaxonomySchema = z.strictObject({
  genreIds: z
    .array(genreIdSchema)
    .max(2000)
    .refine(unique, "Duplicate genres are not allowed."),
  keywordIds: z
    .array(discoveryKeywordIdSchema)
    .max(2000)
    .refine(unique, "Duplicate keywords are not allowed."),
  keywordEvidence: z
    .array(
      z.strictObject({
        keywordId: z.enum(["keywords:yaoi", "keywords:yuri"]),
        sourceUrl: evidenceUrl,
        note: z.string().trim().min(10).max(500),
        explicitlyClassified: z.literal(true),
      }),
    )
    .max(2)
    .refine(
      (rows) => unique(rows.map((row) => row.keywordId)),
      "Duplicate classification evidence is not allowed.",
    ),
});
export type CanonicalTaxonomySelection = z.infer<
  typeof canonicalTaxonomySchema
>;
export function emptyTaxonomySelection(): CanonicalTaxonomySelection {
  return { genreIds: [], keywordIds: [], keywordEvidence: [] };
}
export function approvedGenres(
  type: TaxonomyMediaType,
  terms: readonly TaxonomyTerm[] = [],
): readonly TaxonomyTerm[] {
  return terms.filter(
    (term) =>
      term.id.startsWith("genres:") &&
      term.status === "ACTIVE" &&
      (term.mediaTypes as readonly string[]).includes(type),
  );
}
export function approvedKeywords<
  T extends Pick<TaxonomyTerm, "id" | "status" | "mediaTypes"> = TaxonomyTerm,
>(type: TaxonomyMediaType, terms: readonly T[] = []): readonly T[] {
  return terms.filter(
    (term) =>
      term.id.startsWith("keywords:") &&
      term.status === "ACTIVE" &&
      !isExcludedKeyword(term.id) &&
      (term.mediaTypes as readonly string[]).includes(type),
  );
}
export function taxonomyTerm(
  id: string,
  terms: readonly TaxonomyTerm[] = [],
): TaxonomyTerm | undefined {
  return terms.find((term) => term.id === id);
}
export function taxonomySelectionIssues(
  selection: CanonicalTaxonomySelection,
  type: TaxonomyMediaType,
  adminConfirmedAnime: boolean,
  terms: readonly Pick<
    TaxonomyTerm,
    "id" | "status" | "mediaTypes" | "condition"
  >[] = [],
) {
  const issues: { code: string; path: string }[] = [];
  for (const [field, ids] of [
    ["genreIds", selection.genreIds],
    ["keywordIds", selection.keywordIds],
  ] as const) {
    for (const id of ids) {
      const term = terms.find((term) => term.id === id);
      if (!term || term.status !== "ACTIVE" || isExcludedKeyword(id))
        issues.push({
          code: "TAXONOMY_UNAVAILABLE",
          path: `canonicalTaxonomy.${field}`,
        });
      if (!term || !term.mediaTypes.includes(type))
        issues.push({
          code: "TAXONOMY_NOT_APPLICABLE",
          path: `canonicalTaxonomy.${field}`,
        });
      if (
        term?.condition &&
        (!adminConfirmedAnime ||
          !selection.keywordEvidence.some((row) => row.keywordId === id))
      )
        issues.push({
          code: "TAXONOMY_CLASSIFICATION_EVIDENCE_REQUIRED",
          path: "canonicalTaxonomy.keywordIds",
        });
    }
  }
  if (
    selection.keywordEvidence.some(
      (row) => !selection.keywordIds.includes(row.keywordId),
    )
  )
    issues.push({
      code: "TAXONOMY_UNUSED_EVIDENCE",
      path: "canonicalTaxonomy.keywordEvidence",
    });
  return issues;
}
/** One collection for manual, provider-match and future proposal interactions. */
export function toggleTaxonomySelection(
  selection: CanonicalTaxonomySelection,
  kind: "genres" | "keywords",
  id: string,
): CanonicalTaxonomySelection {
  if (kind === "genres") {
    const value = genreIdSchema.parse(id);
    return {
      ...selection,
      genreIds: selection.genreIds.includes(value)
        ? selection.genreIds.filter((item) => item !== value)
        : [...selection.genreIds, value],
    };
  }
  const value = discoveryKeywordIdSchema.parse(id);
  const removing = selection.keywordIds.includes(value);
  return {
    ...selection,
    keywordIds: removing
      ? selection.keywordIds.filter((item) => item !== value)
      : [...selection.keywordIds, value],
    keywordEvidence: removing
      ? selection.keywordEvidence.filter((row) => row.keywordId !== value)
      : selection.keywordEvidence,
  };
}
export function taxonomySearchKey(value: string) {
  return value
    .replace(/[™®©]/gu, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
export function searchTaxonomy(terms: readonly TaxonomyTerm[], query: string) {
  const words = taxonomySearchKey(query).split(/\s+/).filter(Boolean);
  return terms.filter((term) => {
    const haystack = taxonomySearchKey(
      [term.name, term.slug, term.definition, ...term.aliases].join(" "),
    );
    return words.every((word) => haystack.includes(word));
  });
}
export function matchProviderTaxonomy(
  kind: "genres" | "keywords",
  type: TaxonomyMediaType,
  label: string,
  terms: readonly TaxonomyTerm[] = [],
) {
  const key = taxonomySearchKey(label);
  if (!key) return null;
  const matches = (
    kind === "genres"
      ? approvedGenres(type, terms)
      : approvedKeywords(type, terms)
  ).filter((term) =>
    [term.name, term.slug, ...term.aliases].some(
      (name) => taxonomySearchKey(name) === key,
    ),
  );
  return matches.length === 1 ? matches[0]! : null;
}
export interface ProviderTaxonomyReference {
  identity: ProviderIdentity;
  name: string;
  provenance: Provenance;
}
export function providerTaxonomyMatches(
  kind: "genres" | "keywords",
  type: TaxonomyMediaType,
  references: readonly ProviderTaxonomyReference[],
  terms: readonly TaxonomyTerm[] = [],
) {
  const matches = new Map<
    string,
    { term: TaxonomyTerm; sources: ProviderTaxonomyReference[] }
  >();
  for (const reference of references) {
    if (
      !(kind === "genres"
        ? reference.identity.entity === "genre"
        : ["keyword", "theme"].includes(reference.identity.entity))
    )
      continue;
    const term = matchProviderTaxonomy(kind, type, reference.name, terms);
    if (!term) continue;
    const group = matches.get(term.id) ?? { term, sources: [] };
    if (
      !group.sources.some(
        (row) =>
          row.identity.provider === reference.identity.provider &&
          row.identity.entity === reference.identity.entity &&
          row.identity.id === reference.identity.id,
      )
    )
      group.sources.push(reference);
    matches.set(term.id, group);
  }
  return [...matches.values()];
}
/** UI-only handoff for future enrichment; no generation or acceptance API. */
export interface TaxonomySuggestion {
  termId: GenreId | DiscoveryKeywordId;
  explanation?: string;
}
