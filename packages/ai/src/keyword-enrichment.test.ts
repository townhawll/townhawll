import { describe, expect, it } from "vitest";
import {
  initialEditorialDocument,
  editorialField,
  missing,
} from "@townhawll/content/editorial";
import { handoff } from "../../content/src/editorial/fixtures.ts";
import { bootstrapSnapshot } from "../../content/src/taxonomy/fixtures.ts";
import {
  keywordEvidence,
  keywordMessages,
  keywordVocabulary,
  validateKeywordProposal,
  revalidateKeywordSuggestion,
} from "./keyword-enrichment.ts";
import { keywordsTask, resolveEnrichmentTask } from "./tasks.ts";
import { keywordResponseSchema } from "./keyword-proposal.ts";
import regressions from "./fixtures/keyword-regressions.json" with { type: "json" };

function document(type: "MOVIE" | "SERIES" | "GAME", text: string) {
  const doc = initialEditorialDocument(handoff(type));
  doc.source.title.overview = editorialField(
    text,
    doc.source.title.mappings[0]!,
  );
  return doc;
}
type Document = ReturnType<typeof document>;
function suggestion(
  doc: Document,
  id: string,
  patch: Record<string, unknown> = {},
) {
  return {
    id,
    rationale: "A central feature described in the supplied source.",
    basis: "DIRECT",
    prominence: "DEFINING",
    evidenceIds: keywordEvidence(doc)
      .slice(0, 1)
      .map((row) => row.id),
    spoilerRisk: false,
    ...patch,
  };
}
function validate(
  doc: Document,
  items: unknown[],
  taxonomy = bootstrapSnapshot,
) {
  return validateKeywordProposal(
    { version: 1, suggestions: items },
    doc,
    taxonomy,
  );
}
describe("grounded discovery keyword enrichment", () => {
  it.each([
    [
      "MOVIE",
      "An undercover spy infiltrates an organized crime syndicate and exposes its mafia leaders.",
      ["keywords:espionage", "keywords:gangster"],
    ],
    [
      "SERIES",
      "A limited series follows a detective investigating a murder mystery in a coastal town.",
      ["keywords:miniseries"],
    ],
    [
      "GAME",
      "An open-world sandbox lets players craft tools and build a base.",
      [
        "keywords:open-world",
        "keywords:sandbox",
        "keywords:crafting",
        "keywords:base-building",
      ],
    ],
  ] as const)(
    "retains source-supported %s suggestions with server-owned excerpts",
    (type, text, ids) => {
      const doc = document(type, text),
        result = validate(
          doc,
          ids.map((id) => suggestion(doc, id)),
        );
      expect(result.suggestions.map((row) => row.id)).toEqual(ids);
      expect(result.identity).toEqual(doc.source.title.identity);
      expect(result.mode).toBe("SOURCE_SUPPORTED");
      for (const row of result.suggestions)
        expect(row.evidence[0]!.excerpt).toBe(text);
    },
  );
  it("keeps evidence deterministic and bounded, excluding provider tags, media and requirements", () => {
    const doc = document(
      "GAME",
      "A detailed source describes crafting and sandbox experimentation. ".repeat(
        300,
      ),
    );
    const first = keywordEvidence(doc);
    expect(first).toEqual(keywordEvidence(doc));
    expect(first.length).toBeLessThanOrEqual(10);
    expect(first.every((row) => row.excerpt.length <= 500)).toBe(true);
    const messages = keywordMessages(doc, bootstrapSnapshot),
      context = JSON.parse(messages[1]!.content) as Record<string, unknown>;
    expect(Object.keys(context).sort()).toEqual(
      [
        "identity",
        "type",
        "title",
        "originalReleaseYear",
        "evidence",
        "vocabulary",
      ].sort(),
    );
    expect(JSON.stringify(messages)).not.toContain("keywords:betrayal");
    expect(JSON.stringify(messages)).not.toContain("keywords:class-conflict");
  });
  it("accepts a successful empty result and withholds claims without description evidence", () => {
    const doc = document("MOVIE", "");
    doc.source.title.overview = missing;
    expect(validate(doc, []).suggestions).toEqual([]);
    expect(
      validate(doc, [suggestion(doc, "keywords:espionage")]).suggestions,
    ).toEqual([]);
    expect(keywordEvidence(doc)).toEqual([]);
  });
  it("retains valid items independently of invalid IDs, duplicates, basis, length and evidence", () => {
    const doc = document(
      "MOVIE",
      "An undercover spy infiltrates an organized crime syndicate and exposes its mafia leaders.",
    );
    const result = validate(doc, [
      suggestion(doc, "keywords:espionage"),
      suggestion(doc, "keywords:betrayal"),
      suggestion(doc, "keywords:class-conflict"),
      suggestion(doc, "keywords:not-approved"),
      suggestion(doc, "keywords:espionage"),
      suggestion(doc, "keywords:gangster", {
        basis: "MODEL_KNOWLEDGE",
        evidenceIds: [],
      }),
      suggestion(doc, "keywords:gangster", { rationale: "x".repeat(500) }),
      suggestion(doc, "keywords:gangster", {
        evidenceIds: ["invented-evidence"],
      }),
      suggestion(doc, "keywords:gangster"),
    ]);
    expect(result.suggestions.map((row) => row.id)).toEqual([
      "keywords:espionage",
      "keywords:gangster",
    ]);
    expect(result.diagnostics).toHaveLength(7);
  });
  it("uses current database snapshots rather than a fixed vocabulary count", () => {
    const doc = document(
      "MOVIE",
      "An undercover spy operates in a noir setting.",
    );
    const template = bootstrapSnapshot.terms.find(
      (term) => term.id === "keywords:espionage",
    )!;
    const custom = {
      ...template,
      id: "keywords:custom-setting",
      name: "Noir setting",
      slug: "custom-setting",
      definition: "A deliberately described noir setting.",
      group: "SETTING_WORLD" as const,
    };
    const taxonomy = {
      ...bootstrapSnapshot,
      terms: [custom, { ...template, status: "RETIRED" as const }],
    };
    const result = validate(
      doc,
      [suggestion(doc, template.id), suggestion(doc, custom.id)],
      taxonomy,
    );
    expect(result.suggestions.map((row) => row.id)).toEqual([custom.id]);
  });
  it("rejects inapplicable and conditional classifications without inferring anime", () => {
    const doc = document(
      "GAME",
      "A western frontier game with yaoi relationships and anime-style art.",
    );
    doc.edits.changes.title = {
      isAnime: editorialField(true, doc.source.title.mappings[0]!),
    };
    const result = validate(doc, [
      suggestion(doc, "keywords:yaoi"),
      suggestion(doc, "keywords:mass-movie"),
      suggestion(doc, "keywords:miniseries"),
      suggestion(doc, "keywords:sitcom"),
    ]);
    expect(result.suggestions).toEqual([]);
    for (const type of ["MOVIE", "SERIES"] as const) {
      const screen = document(
        type,
        "A yaoi anime about a romantic relationship.",
      );
      screen.edits.changes.title = {
        isAnime: editorialField(true, screen.source.title.mappings[0]!),
      };
      expect(
        keywordVocabulary(screen, bootstrapSnapshot).some(
          (term) => term.condition,
        ),
      ).toBe(false);
      expect(
        validate(screen, [
          suggestion(screen, "keywords:yaoi"),
          suggestion(screen, "keywords:western-frontier"),
        ]).suggestions,
      ).toEqual([]);
    }
  });
  it("leaves semantic relevance, negation and indirect wording to editors", () => {
    const doc = document(
      "GAME",
      "A fast-paced arcade game offers competitive matches with friends. It is not an open-world game.",
    );
    const ids = [
      "keywords:open-world",
      "keywords:choices-matter",
      "keywords:multiple-endings",
      "keywords:lighthearted",
      "keywords:cyberpunk",
      "keywords:inspirational",
    ];
    const result = validate(
      doc,
      ids.map((id) => suggestion(doc, id)),
    );
    expect(result.suggestions.map((row) => row.id)).toEqual(ids);
    expect(result.diagnostics).toEqual([]);
    for (const row of result.suggestions)
      expect(
        revalidateKeywordSuggestion(row, doc, bootstrapSnapshot),
      ).not.toBeNull();
  });
  it("preserves a model spoiler flag as a review note rather than rejecting it", () => {
    const doc = document(
      "SERIES",
      "A detective follows an organized crime syndicate.",
    );
    const result = validate(doc, [
      suggestion(doc, "keywords:gangster", { spoilerRisk: true }),
    ]);
    expect(result.suggestions).toHaveLength(1);
    expect(result.suggestions[0]!.warnings).toEqual([
      "The AI flagged a potential spoiler; review before accepting.",
    ]);
    expect(result.diagnostics).toEqual([]);
    expect(
      revalidateKeywordSuggestion(
        result.suggestions[0]!,
        doc,
        bootstrapSnapshot,
      ),
    ).not.toBeNull();
  });
  it("does not reject spoiler-like or later-season wording through regex rules", () => {
    const doc = document(
      "SERIES",
      "In season 4 a mafia syndicate becomes the detective's new enemy.",
    );
    const result = validate(doc, [
      suggestion(doc, "keywords:gangster", {
        rationale:
          "The final twist reveals that the detective is secretly the killer.",
      }),
    ]);
    expect(result.suggestions).toHaveLength(1);
    expect(result.suggestions[0]!.warnings).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });
  it("preserves the AI's declared basis without inferring it from literal wording", () => {
    const doc = document(
      "MOVIE",
      "An undercover spy uncovers a mafia organization operating through a family business.",
    );
    const result = validate(doc, [suggestion(doc, "keywords:gangster")]);
    expect(result.suggestions[0]!.basis).toBe("DIRECT");
    expect(result.suggestions[0]!.warnings).toEqual([]);
  });
  it("retains different keywords sharing evidence, while deduplicating identical IDs", () => {
    const doc = document(
      "GAME",
      "A supernatural tale takes place in a fantasy world ruled by magic.",
    );
    const result = validate(doc, [
      suggestion(doc, "keywords:fantasy-world"),
      suggestion(doc, "keywords:supernatural"),
      suggestion(doc, "keywords:fantasy-world"),
    ]);
    expect(result.suggestions.map((row) => row.id)).toEqual([
      "keywords:fantasy-world",
      "keywords:supernatural",
    ]);
    expect(result.diagnostics).toEqual([
      { id: "keywords:fantasy-world", code: "DUPLICATE" },
    ]);
  });
  it("rechecks server-owned evidence and refuses altered quotations", () => {
    const doc = document(
      "MOVIE",
      "An undercover spy infiltrates an organized crime syndicate and exposes mafia leaders.",
    );
    const row = validate(doc, [suggestion(doc, "keywords:espionage")])
      .suggestions[0]!;
    expect(
      revalidateKeywordSuggestion(row, doc, bootstrapSnapshot),
    ).not.toBeNull();
    expect(
      revalidateKeywordSuggestion(
        {
          ...row,
          evidence: row.evidence.map((source) => ({
            ...source,
            excerpt: "An invented quotation.",
          })),
        },
        doc,
        bootstrapSnapshot,
      ),
    ).toBeNull();
  });
  it("retains a distinct paranormal discovery angle when separately cited", () => {
    const doc = document(
      "GAME",
      "The story explores a fantasy world ruled by magic. A supernatural haunting follows restless spirits with their own independent conflict.",
    );
    const evidence = keywordEvidence(doc);
    expect(
      validate(doc, [
        suggestion(doc, "keywords:fantasy-world"),
        suggestion(doc, "keywords:supernatural", {
          evidenceIds: [evidence[0]!.id, evidence[1]!.id],
        }),
      ]).suggestions,
    ).toHaveLength(2);
  });
  it.each(regressions.fixtures)(
    "leaves historical relevance judgments for $title to editorial review",
    (fixture) => {
      const doc = document("GAME", fixture.description);
      const result = validate(
        doc,
        fixture.historicalEditorialJudgment.reject.map((id) =>
          suggestion(doc, id),
        ),
      );
      expect(result.suggestions.map((row) => row.id)).toEqual(
        fixture.historicalEditorialJudgment.reject,
      );
      expect(result.diagnostics).toEqual([]);
    },
  );
  it("rejects missing/repeated citations and empty rationales, but accepts concise rationales", () => {
    const doc = document(
      "MOVIE",
      "A former criminal tries to make amends with the people he hurt.",
    );
    const id = keywordEvidence(doc)[0]!.id;
    const result = validate(doc, [
      suggestion(doc, "keywords:redemption", { rationale: "  " }),
      suggestion(doc, "keywords:redemption", { evidenceIds: [id, id] }),
      suggestion(doc, "keywords:redemption", { evidenceIds: ["invented"] }),
      suggestion(doc, "keywords:redemption", { rationale: "Atonement" }),
    ]);
    expect(result.diagnostics.map((row) => row.code)).toEqual([
      "INVALID_ITEM",
      "INVALID_EVIDENCE",
      "INVALID_EVIDENCE",
    ]);
    expect(result.suggestions).toHaveLength(1);
    expect(
      revalidateKeywordSuggestion(
        result.suggestions[0]!,
        doc,
        bootstrapSnapshot,
      ),
    ).not.toBeNull();
  });
  it("keeps old policies unresolvable and new policy proposals free of semantic diagnostics", () => {
    expect(
      resolveEnrichmentTask({
        task: "KEYWORDS",
        outputContract: keywordsTask.id,
        promptVersion: keywordsTask.promptVersion,
        policyVersion: "source-keywords.v1",
      }),
    ).toBeNull();
    expect(
      resolveEnrichmentTask({
        task: "KEYWORDS",
        outputContract: keywordsTask.id,
        promptVersion: keywordsTask.promptVersion,
        policyVersion: keywordsTask.policyVersion,
      }),
    ).toBe(keywordsTask);
  });
  it("distinguishes literal premises from comparisons and resolves the earlier queued prompt", () => {
    const doc = document(
      "MOVIE",
      "Two strangers imagine a different life through their letters.",
    );
    const active = keywordMessages(doc, bootstrapSnapshot);
    expect(active[0]?.content).toContain("does not establish literal fantasy");
    expect(active[0]?.content).toContain(
      "a substantial part of a person's life or career",
    );
    expect(keywordMessages(doc, bootstrapSnapshot, false)[1]).toEqual(
      active[1],
    );
    expect(
      resolveEnrichmentTask({
        task: "KEYWORDS",
        outputContract: keywordsTask.id,
        policyVersion: keywordsTask.policyVersion,
        promptVersion: "discovery-keywords.v1",
      })?.promptVersion,
    ).toBe("discovery-keywords.v1");
  });
  it("rejects malformed envelopes and arbitrary output fields", () => {
    expect(() =>
      keywordResponseSchema.parse({ version: 1, suggestions: [], anime: true }),
    ).toThrow();
    expect(() =>
      keywordResponseSchema.parse({ version: 2, suggestions: [] }),
    ).toThrow();
  });
});
