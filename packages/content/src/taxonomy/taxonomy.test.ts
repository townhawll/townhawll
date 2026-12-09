import { describe, it, expect } from "vitest";
import { GENRES, DISCOVERY_KEYWORDS } from "./bootstrap.ts";
import { bootstrapSnapshot } from "./fixtures.ts";
import {
  approvedGenres,
  approvedKeywords,
  canonicalTaxonomySchema,
  emptyTaxonomySelection,
  matchProviderTaxonomy,
  providerTaxonomyMatches,
  searchTaxonomy,
  taxonomyTerm,
  taxonomySelectionIssues,
  toggleTaxonomySelection,
  type TaxonomyTerm,
} from "./index.ts";
import { taxonomyFieldsSchema } from "./contracts.ts";
import {
  initialEditorialDocument,
  acceptedEditorialSubmission,
  validateEditorialEdits,
  editorialField,
} from "../editorial/document.ts";
import { editorialDocumentSchema } from "../editorial/contracts.ts";
import { reviewEditorialDocument } from "../editorial/service.ts";
import { handoff } from "../editorial/fixtures.ts";
const terms = bootstrapSnapshot.terms,
  clear = { exact: [], possible: [], truncated: false };
describe("one-time approved bootstrap dataset", () => {
  it("contains the exact initial screen/game options and 105 keywords without duplicate identities", () => {
    expect(GENRES).toHaveLength(34);
    expect(DISCOVERY_KEYWORDS).toHaveLength(105);
    const screen =
      "Action|Adventure|Comedy|Crime|Drama|Fantasy|Historical|Horror|Mystery|Musical|Romance|Science Fiction|Sports|Thriller|War|Western|Family|Documentary"
        .split("|")
        .sort();
    const games =
      "Action|Adventure|Action RPG|RPG|Shooter|Strategy|Simulation|Sports|Racing|Puzzle|Platformer|Horror|Fighting|Rhythm|Visual Novel|Survival|Stealth|Management|Party|Arcade"
        .split("|")
        .sort();
    expect(
      approvedGenres("MOVIE", terms)
        .map((t) => t.name)
        .sort(),
    ).toEqual(screen);
    expect(
      approvedGenres("SERIES", terms)
        .map((t) => t.name)
        .sort(),
    ).toEqual(screen);
    expect(
      approvedGenres("GAME", terms)
        .map((t) => t.name)
        .sort(),
    ).toEqual(games);
    expect(new Set(terms.map((t) => t.id)).size).toBe(139);
    for (const t of terms) {
      expect(t.id).toBe((t.group ? "keywords:" : "genres:") + t.slug);
      if (t.group) expect(t.definition!.length).toBeGreaterThan(10);
    }
  });
  it.each([
    "betrayal",
    "class-conflict",
    "time-loop",
    "anime",
    "animation",
    "remake",
    "exploration",
  ])("does not bootstrap or map excluded/retired %s", (slug) => {
    expect(terms.some((t) => t.id === `keywords:${slug}`)).toBe(false);
    for (const type of ["MOVIE", "SERIES", "GAME"] as const)
      expect(matchProviderTaxonomy("keywords", type, slug, terms)).toBeNull();
  });
  it("preserves protected identities and applicability", () => {
    expect(taxonomyTerm("keywords:espionage", terms)?.name).toBe("Spy");
    expect(taxonomyTerm("keywords:political-intrigue", terms)?.name).toBe(
      "Politics",
    );
    expect(taxonomyTerm("keywords:gangster", terms)).toBeDefined();
    expect(taxonomyTerm("keywords:inspirational", terms)).toBeDefined();
    for (const slug of ["miniseries", "sitcom"])
      expect(taxonomyTerm(`keywords:${slug}`, terms)?.mediaTypes).toEqual([
        "SERIES",
      ]);
    expect(taxonomyTerm("keywords:mass-movie", terms)?.mediaTypes).toEqual([
      "MOVIE",
    ]);
    expect(
      taxonomyTerm("keywords:western-frontier", terms)?.mediaTypes,
    ).toEqual(["GAME"]);
  });
});
describe("snapshot-driven taxonomy rules", () => {
  it("accepts new database identities without changing a code allowlist and fails closed without a snapshot", () => {
    const added: TaxonomyTerm = {
      ...terms[0]!,
      id: "genres:new-approved-term",
      slug: "new-approved-term",
      name: "New approved term",
      databaseId: "new_term",
      mediaTypes: ["MOVIE"],
    };
    const selection = {
      ...emptyTaxonomySelection(),
      genreIds: ["genres:new-approved-term" as const],
    };
    expect(canonicalTaxonomySchema.safeParse(selection).success).toBe(true);
    expect(
      taxonomySelectionIssues(selection, "MOVIE", false).length,
    ).toBeGreaterThan(0);
    expect(
      taxonomySelectionIssues(selection, "MOVIE", false, [...terms, added]),
    ).toEqual([]);
    expect(approvedGenres("MOVIE", [added])).toEqual([added]);
    expect(approvedGenres("MOVIE")).toEqual([]);
  });
  it("keeps retired and unknown references readable but excludes them from mapping/acceptance", () => {
    const retired = { ...terms[0]!, status: "RETIRED" as const };
    const selection = {
      ...emptyTaxonomySelection(),
      genreIds: [retired.id as `genres:${string}`],
    };
    expect(canonicalTaxonomySchema.safeParse(selection).success).toBe(true);
    expect(taxonomyTerm(retired.id, [retired])).toEqual(retired);
    expect(approvedGenres("MOVIE", [retired])).toEqual([]);
    expect(
      matchProviderTaxonomy("genres", "MOVIE", retired.name, [retired]),
    ).toBeNull();
    expect(
      taxonomySelectionIssues(selection, "MOVIE", false, [retired]),
    ).toContainEqual({
      code: "TAXONOMY_UNAVAILABLE",
      path: "canonicalTaxonomy.genreIds",
    });
  });
  it("requires explicit anime confirmation and classification evidence", () => {
    const d = initialEditorialDocument(handoff("SERIES"));
    d.edits.canonicalTaxonomy = {
      ...emptyTaxonomySelection(),
      keywordIds: ["keywords:yaoi"],
    };
    expect(
      reviewEditorialDocument(d, clear, bootstrapSnapshot).errors.some(
        (i) => i.code === "TAXONOMY_CLASSIFICATION_EVIDENCE_REQUIRED",
      ),
    ).toBe(true);
    d.edits.changes.title = {
      isAnime: editorialField(true, d.source.title.mappings[0]!),
    };
    d.edits.canonicalTaxonomy.keywordEvidence = [
      {
        keywordId: "keywords:yaoi",
        sourceUrl: "https://example.org/classification",
        note: "Explicit source classification",
        explicitlyClassified: true,
      },
    ];
    expect(reviewEditorialDocument(d, clear, bootstrapSnapshot).errors).toEqual(
      [],
    );
  });
  it("preserves original provider evidence and explicit alias matches", () => {
    expect(
      matchProviderTaxonomy("genres", "GAME", "role-playing (rpg)", terms)?.id,
    ).toBe("genres:rpg");
    expect(matchProviderTaxonomy("genres", "MOVIE", "sci-fi", terms)?.id).toBe(
      "genres:science-fiction",
    );
    expect(
      matchProviderTaxonomy("genres", "MOVIE", "Action & Adventure", terms),
    ).toBeNull();
    const provenance = handoff().candidate.title.mappings[0]!,
      reference = {
        identity: { provider: "TMDB", entity: "keyword", id: "1" } as const,
        name: "espionage",
        provenance,
      };
    const matches = providerTaxonomyMatches(
      "keywords",
      "MOVIE",
      [reference, reference],
      terms,
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.sources).toEqual([reference]);
    expect(matches[0]?.term.id).toBe("keywords:espionage");
  });
  it("supports unrestricted dynamic counts, duplicate prevention and search without fuzzy remapping", () => {
    let selection = emptyTaxonomySelection();
    for (const t of DISCOVERY_KEYWORDS)
      selection = toggleTaxonomySelection(selection, "keywords", t.id);
    expect(selection.keywordIds).toHaveLength(105);
    expect(
      canonicalTaxonomySchema.safeParse({
        ...selection,
        keywordIds: [...selection.keywordIds, "keywords:new-term"],
      }).success,
    ).toBe(true);
    expect(
      canonicalTaxonomySchema.safeParse({
        ...selection,
        genreIds: ["genres:action", "genres:action"],
      }).success,
    ).toBe(false);
    expect(
      searchTaxonomy(approvedKeywords("GAME", terms), "dungeon crawler").map(
        (t) => t.id,
      ),
    ).toEqual(["keywords:dungeon-crawler"]);
    expect(searchTaxonomy(terms, "zzzxxy")).toEqual([]);
    expect(
      taxonomyFieldsSchema.safeParse({
        name: "Science Fiction",
        definition: null,
        aliases: ["sci-fi", "sci fi"],
        mediaTypes: ["MOVIE"],
        group: null,
      }).success,
    ).toBe(true);
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "round trips %s drafts without altering provider data",
    (type) => {
      const d = initialEditorialDocument(handoff(type)),
        original = structuredClone(d.source);
      d.edits.canonicalTaxonomy = {
        ...emptyTaxonomySelection(),
        genreIds: ["genres:action"],
        keywordIds: ["keywords:revenge"],
      };
      d.edits = validateEditorialEdits(d, d.edits);
      const reopened = editorialDocumentSchema.parse(
        JSON.parse(JSON.stringify(d)),
      );
      expect(acceptedEditorialSubmission(reopened).canonicalTaxonomy).toEqual(
        d.edits.canonicalTaxonomy,
      );
      expect(reopened.source).toEqual(original);
      delete reopened.edits.canonicalTaxonomy;
      expect(acceptedEditorialSubmission(reopened).canonicalTaxonomy).toEqual(
        emptyTaxonomySelection(),
      );
    },
  );
  it("rejects unsafe evidence and duplicate identities structurally", () => {
    for (const sourceUrl of [
      "javascript:alert(1)",
      "http://example.com",
      "https://user:pass@example.com",
      "invalid",
    ]) {
      expect(
        canonicalTaxonomySchema.safeParse({
          genreIds: [],
          keywordIds: ["keywords:yuri"],
          keywordEvidence: [
            {
              keywordId: "keywords:yuri",
              sourceUrl,
              note: "Explicit classification",
              explicitlyClassified: true,
            },
          ],
        }).success,
      ).toBe(false);
    }
  });
});
