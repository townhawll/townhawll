import { describe, it, expect } from "vitest";
import { handoff } from "../../content/src/editorial/fixtures.ts";
import {
  initialEditorialDocument,
  editorialField,
  missing,
} from "@townhawll/content/editorial";
import { generationTaxonomySnapshot } from "@townhawll/content/taxonomy";
import { bootstrapSnapshot } from "../../content/src/taxonomy/fixtures.ts";
import {
  titleEvidence,
  titleMessages,
  validateTitleProposal,
} from "./title-enrichment.ts";
import { titleProposalSchema, type TitleProposal } from "./title-proposal.ts";
import {
  isReviewableEditorialPrompt,
  overviewGenresTask,
  resolveEnrichmentTask,
} from "./tasks.ts";
import captures from "./fixtures/overview-regressions.json" with { type: "json" };

export function titleFixture(
  type: "MOVIE" | "SERIES" | "GAME" = "MOVIE",
  overview = "A young investigator arrives in a remote town to uncover the cause of a disappearance, confronting a community determined to protect its secrets.",
) {
  const document = initialEditorialDocument(handoff(type));
  document.source.title.overview = editorialField(
    overview,
    document.source.title.mappings[0]!,
  );
  const taxonomy = generationTaxonomySnapshot(bootstrapSnapshot, type);
  const evidence = titleEvidence(document);
  const descriptionId = evidence.evidence.find(
    (row) => row.kind === "DESCRIPTION",
  )!.id;
  const result: TitleProposal = {
    version: 1,
    overview: {
      status: "PROPOSED",
      text: "An investigator searches for a missing person in a secluded town whose residents guard secrets that complicate the search.",
      evidenceIds: [descriptionId],
      diagnostics: [],
    },
    genres: {
      suggestions: [
        {
          id: type === "GAME" ? "genres:adventure" : "genres:drama",
          rationale: "The central personal conflict supports this genre.",
          evidenceIds: [descriptionId],
        },
      ],
      diagnostics: [],
    },
  };
  return { document, taxonomy, result };
}
describe("grounded overview and genre proposals", () => {
  it.each([
    ["MOVIE", "attribute allegations"],
    ["SERIES", "series-wide setup or recurring conflict"],
    ["GAME", "For a non-narrative game"],
  ] as const)(
    "guides %s writing with a flexible structure and grounded specifics",
    (type, format) => {
      const { document, taxonomy } = titleFixture(type);
      const prompt = titleMessages(document, taxonomy)[0]!.content;
      expect(prompt).toContain(format);
      expect(prompt).toContain(
        "180–350 characters including spaces and 2–3 sentences",
      );
      expect(prompt).toContain(
        "Use specific names and locations when supported",
      );
      expect(prompt).toContain(
        "plans or strategies for resolving the conflict",
      );
      expect(prompt).toContain("End as soon as the setup is clear");
      expect(prompt).toContain(
        "Keep citations and uncertainty notes outside the prose",
      );
      expect(prompt).toContain("Missing descriptions require null text");
      expect(prompt).toContain("cite supplied DESCRIPTION evidence IDs");
    },
  );

  it("uses new prompt receipts while resolving already queued prior prompts", () => {
    const receipt = {
      task: overviewGenresTask.task,
      outputContract: overviewGenresTask.id,
      promptVersion: overviewGenresTask.promptVersion,
      policyVersion: overviewGenresTask.policyVersion,
    };
    expect(receipt.promptVersion).toBe("overview-genres.v5");
    expect(resolveEnrichmentTask(receipt)).toBe(overviewGenresTask);
    const { document, taxonomy } = titleFixture();
    const currentMessages = titleMessages(document, taxonomy);
    for (const [promptVersion, style] of [
      ["overview-genres.v1", "legacy"],
      ["overview-genres.v2", "previous"],
      ["overview-genres.v3", "v3"],
      ["overview-genres.v4", "v4"],
    ] as const) {
      expect(
        resolveEnrichmentTask({ ...receipt, promptVersion })?.promptVersion,
      ).toBe(promptVersion);
      const priorMessages = titleMessages(document, taxonomy, style);
      expect(priorMessages[0]).not.toEqual(currentMessages[0]);
      expect(priorMessages[1]).toEqual(currentMessages[1]);
    }
    expect(
      isReviewableEditorialPrompt("OVERVIEW_GENRES", "overview-genres.v4"),
    ).toBe(true);
    const earlier = titleMessages(document, taxonomy, "v4");
    const genreRules = (text: string) =>
      text.slice(text.indexOf("Usually choose one to three genres"));
    expect(genreRules(currentMessages[0]!.content)).toBe(
      genreRules(earlier[0]!.content),
    );
  });

  it("retains a grounded one-sentence proposal shorter than the writing target", () => {
    const f = titleFixture();
    f.result.overview.text =
      "An investigator searches for a missing person in a secretive town.";
    expect(
      validateTitleProposal(f.result, f.document, f.taxonomy).overview,
    ).toEqual(f.result.overview);
  });

  it.each([
    [
      "A listless Wade Wilson returns to being Deadpool when his homeworld is threatened.",
      "Wade Wilson races against time to save his homeworld with Wolverine.",
    ],
    [
      "Rick Deckard is called out of retirement to find four escaped replicants in Los Angeles in 2019.",
      "In the perpetual rain of Los Angeles, Rick Deckard finds four escaped replicants.",
    ],
    [
      "Harihar Ray leaves his rural Bengal village in search of work.",
      "Harihar Ray abandons his village to seek work while his family struggles.",
    ],
  ])(
    "flags added intent, urgency or atmosphere against the cited source",
    (description, prose) => {
      const f = titleFixture("MOVIE", description);
      f.result.overview.text = prose;
      const output = validateTitleProposal(f.result, f.document, f.taxonomy);
      expect(output.overview.status).toBe("REVIEW_NEEDED");
      expect(output.overview.diagnostics).toContain(
        "Check the cited wording for added intent, urgency, atmosphere or personal stakes.",
      );
    },
  );

  it("flags invented personal stakes and a speculative conclusion", () => {
    const f = titleFixture(
      "MOVIE",
      "Carroll Shelby and Ken Miles build a race car for Ford and take on Ferrari at Le Mans.",
    );
    f.result.overview.text =
      "Carroll Shelby and Ken Miles race Ferrari at Le Mans, risking their careers if they fail. Success could rewrite automotive history.";
    const { overview } = validateTitleProposal(
      f.result,
      f.document,
      f.taxonomy,
    );
    expect(overview.status).toBe("REVIEW_NEEDED");
    expect(overview.diagnostics).toContain(
      "Review the final sentence for speculative consequences.",
    );
    expect(overview.diagnostics.join(" ")).toContain("personal stakes");
  });

  it("uses the exact IGDB storyline when cited and rejects another game's storyline", () => {
    const f = titleFixture(
      "GAME",
      "The sequel introduces new stages and power moves.",
    );
    if (!("game" in f.document.source)) throw Error("Game fixture required");
    const source = f.document.source.title.mappings[0]!;
    f.document.source.game.sourceStoryline = editorialField(
      "Players throw a flying disc at opponents.",
      source,
    );
    const storyline = titleEvidence(f.document).evidence.find((row) =>
      row.id.endsWith(":storyline"),
    )!;
    expect(storyline.text).toBe("Players throw a flying disc at opponents.");
    expect(
      titleMessages(f.document, f.taxonomy, "v3")[1]?.content,
    ).not.toContain(":storyline");
    f.document.source.game.sourceStoryline = editorialField(
      "Unrelated gameplay",
      {
        ...source,
        identity: { ...source.identity, id: "999999" },
      },
    );
    expect(
      titleEvidence(f.document).evidence.map((row) => row.id),
    ).not.toContain(storyline.id);
  });

  it("confines provider-only genres to exact matches and rejects uncited period claims", () => {
    const f = titleFixture(
      "MOVIE",
      "Harihar looks for work while his family remains in Bengal.",
    );
    const source = f.document.source.title.mappings[0]!;
    f.document.source.genres = editorialField(
      [
        {
          identity: { provider: "TMDB", entity: "genre", id: "18" },
          name: "Drama",
          provenance: source,
        },
        {
          identity: { provider: "TMDB", entity: "genre", id: "10765" },
          name: "Sci-Fi & Fantasy",
          provenance: source,
        },
      ],
      source,
    );
    f.result.genres.suggestions = [
      {
        id: "genres:drama",
        rationale: "The film chronicles a particular Bengali dynasty.",
        evidenceIds: ["TMDB:genre:18:genre"],
      },
      {
        id: "genres:science-fiction",
        rationale: "The provider lists a combined genre.",
        evidenceIds: ["TMDB:genre:10765:genre"],
      },
      {
        id: "genres:historical",
        rationale: "It depicts rural Bengal in the 1950s.",
        evidenceIds: f.result.overview.evidenceIds,
      },
    ];
    expect(
      validateTitleProposal(f.result, f.document, f.taxonomy).genres
        .suggestions,
    ).toEqual([
      {
        id: "genres:drama",
        rationale: "The provider lists Drama.",
        evidenceIds: ["TMDB:genre:18:genre"],
      },
    ]);
  });
  it("separates competitive disc play from combat or strategy mechanics", () => {
    const f = titleFixture(
      "GAME",
      "Throw discs at opponents with new power moves in a fast-paced, strategic sequel.",
    );
    const source = f.document.source.title.mappings[0]!;
    f.document.source.genres = editorialField(
      [
        {
          identity: { provider: "IGDB", entity: "genre", id: "4" },
          name: "Fighting",
          provenance: source,
        },
        {
          identity: { provider: "IGDB", entity: "genre", id: "14" },
          name: "Sport",
          provenance: source,
        },
      ],
      source,
    );
    f.result.genres.suggestions = [
      {
        id: "genres:fighting",
        rationale: "Opponents compete.",
        evidenceIds: ["IGDB:genre:4:genre", ...f.result.overview.evidenceIds],
      },
      {
        id: "genres:strategy",
        rationale: "The source calls the sequel strategic.",
        evidenceIds: f.result.overview.evidenceIds,
      },
      {
        id: "genres:sports",
        rationale: "IGDB lists Sport.",
        evidenceIds: ["IGDB:genre:14:genre"],
      },
    ];
    expect(
      validateTitleProposal(
        f.result,
        f.document,
        f.taxonomy,
      ).genres.suggestions.map(({ id }) => id),
    ).toEqual(["genres:sports"]);
    f.document.source.title.overview = editorialField(
      "Plan each attack, command an army and manage resources across a campaign.",
      source,
    );
    expect(
      validateTitleProposal(
        f.result,
        f.document,
        f.taxonomy,
      ).genres.suggestions.map(({ id }) => id),
    ).toContain("genres:strategy");
  });

  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "builds bounded, deterministic evidence for %s without unrelated payloads",
    (type) => {
      const f = titleFixture(type),
        first = titleMessages(f.document, f.taxonomy),
        second = titleMessages(f.document, f.taxonomy);
      expect(first).toEqual(second);
      const context = JSON.parse(first[1]!.content) as {
        type: string;
        evidence: unknown[];
        approvedGenres: { id: string }[];
      };
      expect(context.type).toBe(type);
      expect(first[1]!.content).not.toMatch(
        /systemRequirements|personDetails|videos|keywords:|isAnime|anime_signals/,
      );
      expect(context.approvedGenres.length).toBeGreaterThan(0);
      expect(
        validateTitleProposal(f.result, f.document, f.taxonomy).overview.text,
      ).toBe(f.result.overview.text);
    },
  );
  it("withholds unsupported overview text while retaining independent valid genres", () => {
    const f = titleFixture();
    f.result.overview.evidenceIds = ["invented:source"];
    const result = validateTitleProposal(f.result, f.document, f.taxonomy);
    expect(result.overview).toMatchObject({
      text: null,
      status: "INSUFFICIENT_INFORMATION",
    });
    expect(result.genres.suggestions).toHaveLength(1);
  });
  it("does not invent a premise from an identity when descriptions are missing", () => {
    const f = titleFixture();
    f.document.source.title.overview = missing;
    f.result.overview.evidenceIds = [titleEvidence(f.document).evidence[0]!.id];
    expect(
      validateTitleProposal(f.result, f.document, f.taxonomy).overview.text,
    ).toBeNull();
  });
  it("flags sparse provider prose and rejects meaningless or oversized output", () => {
    const f = titleFixture(
      "MOVIE",
      "Two brothers run a public restroom when one of them meets Jaya.",
    );
    expect(
      validateTitleProposal(f.result, f.document, f.taxonomy).overview.status,
    ).toBe("REVIEW_NEEDED");
    f.result.overview.text = "Nothing.";
    expect(
      validateTitleProposal(f.result, f.document, f.taxonomy).overview.text,
    ).toBeNull();
    f.result.overview.text = "x".repeat(1101);
    expect(titleProposalSchema.safeParse(f.result).success).toBe(false);
  });
  it("flags the recorded chronology distortion rather than claiming citations prove temporal truth", () => {
    const f = titleFixture("MOVIE", captures[0]!.overview);
    f.document.source.title.title = "Sardar Udham";
    f.result.overview.text =
      "Udham Singh travels to London, where he spends two decades planning retribution against Michael O'Dwyer.";
    const overview = validateTitleProposal(
      f.result,
      f.document,
      f.taxonomy,
    ).overview;
    expect(overview.status).toBe("REVIEW_NEEDED");
    expect(overview.diagnostics.join(" ")).toContain("chronology");
  });
  it("flags the recorded invented gameplay interpretation without a title-specific exception", () => {
    const f = titleFixture("GAME", captures[1]!.overview);
    f.document.source.title.title = "Windjammers 2";
    f.result.overview.text =
      "Players compete in an expanded wind-based sport, making choices matter across multiple endings in an open-world adventure.";
    const result = validateTitleProposal(f.result, f.document, f.taxonomy);
    expect(result.overview.status).toBe("REVIEW_NEEDED");
    expect(result.overview.diagnostics.join(" ")).toContain("wind-based sport");
    expect(result.overview.diagnostics.join(" ")).toContain("multiple endings");
  });
  it("flags unsupported player counts and scoring claims from live evaluation", () => {
    const f = titleFixture("GAME", captures[1]!.overview);
    f.result.overview.text =
      "Players face off in a two‑player arena, aiming to launch a disc past the opponent’s goal.";
    const overview = validateTitleProposal(
      f.result,
      f.document,
      f.taxonomy,
    ).overview;
    expect(overview.status).toBe("REVIEW_NEEDED");
    expect(overview.diagnostics).toContain(
      "Verify gameplay claim: two-player.",
    );
    expect(overview.diagnostics).toContain(
      "Verify gameplay claim: opponent's goal.",
    );

    const supported = titleFixture(
      "GAME",
      "Opponents in a two-player arena throw a disc toward their opponent's goal to win points. Power moves change a throw's speed and direction.",
    );
    supported.result.overview.text = f.result.overview.text;
    expect(
      validateTitleProposal(
        supported.result,
        supported.document,
        supported.taxonomy,
      ).overview.status,
    ).toBe("PROPOSED");
  });
  it("accepts explicitly supplied game-mode evidence without inventing unsupported mechanics", () => {
    const f = titleFixture("GAME");
    if (f.document.source.title.type !== "GAME")
      throw new Error("Expected game fixture.");
    f.document.source.title.metadata.modes = editorialField(
      ["MULTIPLAYER"],
      f.document.source.title.mappings[0]!,
    );
    f.result.overview.text =
      "An investigation brings players into a secluded community, with multiplayer sessions supported alongside the central search for answers.";
    f.result.overview.evidenceIds.push(
      titleEvidence(f.document).evidence.find(
        (row) => row.kind === "STRUCTURE",
      )!.id,
    );
    expect(
      validateTitleProposal(
        f.result,
        f.document,
        f.taxonomy,
      ).overview.diagnostics.join(" "),
    ).not.toContain("Verify gameplay claim: multiplayer");
  });
  it("flags spoilers and season-specific leakage and preserves provider evidence", () => {
    const f = titleFixture("SERIES"),
      original = structuredClone(f.document.source);
    f.result.overview.text =
      "An investigator follows the case. In the end, the killer is exposed in season 4 and the series finale reveals a conspiracy.";
    const result = validateTitleProposal(f.result, f.document, f.taxonomy);
    expect(result.overview.status).toBe("REVIEW_NEEDED");
    expect(result.overview.diagnostics.join(" ")).toMatch(
      /spoilers.*season-specific/,
    );
    expect(f.document.source).toEqual(original);
  });
  it("withholds unknown, retired, inapplicable, duplicate and identity-only genres independently", () => {
    const f = titleFixture();
    f.result.genres.suggestions.push(
      f.result.genres.suggestions[0]!,
      {
        id: "genres:not-approved",
        rationale: "Invented label",
        evidenceIds: [],
      },
      {
        id: "genres:strategy",
        rationale: "Wrong media",
        evidenceIds: f.result.overview.evidenceIds,
      },
      {
        id: "genres:comedy",
        rationale: "Identity is insufficient",
        evidenceIds: [titleEvidence(f.document).evidence[0]!.id],
      },
    );
    const result = validateTitleProposal(f.result, f.document, f.taxonomy);
    expect(result.genres.suggestions.map((row) => row.id)).toEqual([
      "genres:drama",
    ]);
    const retired = {
      ...f.taxonomy,
      terms: f.taxonomy.terms.map((term) =>
        term.id === "genres:drama"
          ? { ...term, status: "RETIRED" as const }
          : term,
      ),
    };
    expect(
      validateTitleProposal(f.result, f.document, retired).genres.suggestions,
    ).toEqual([]);
    expect(result.overview.text).not.toBeNull();
  });
  it("supports documentary hybrids without accepting anime, keyword or arbitrary patch fields", () => {
    const f = titleFixture();
    f.result.genres.suggestions.push({
      ...f.result.genres.suggestions[0]!,
      id: "genres:documentary",
    });
    expect(
      validateTitleProposal(
        f.result,
        f.document,
        f.taxonomy,
      ).genres.suggestions.map((row) => row.id),
    ).toContain("genres:documentary");
    for (const patch of [
      { isAnime: true },
      { keywords: [] },
      { title: "overwrite" },
    ])
      expect(
        titleProposalSchema.safeParse({ ...f.result, ...patch }).success,
      ).toBe(false);
  });
});
