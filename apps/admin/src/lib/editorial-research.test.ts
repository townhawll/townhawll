import { describe, expect, it } from "vitest";
import {
  editorialField,
  initialEditorialDocument,
  materializeEditorial,
  missing,
} from "@townhawll/content/editorial";
import { bootstrapSnapshot } from "../../../../packages/content/src/taxonomy/fixtures.ts";
import { handoff } from "../../../../packages/content/src/editorial/fixtures.ts";
import { contributorHandoff } from "../../../../packages/content/src/editorial/contributors.fixtures.ts";
import {
  availableResearchCategories,
  buildResearchPrompt,
  researchPeople,
  type ResearchContext,
} from "./editorial-research";

function context(type: "MOVIE" | "SERIES" | "GAME" = "MOVIE"): ResearchContext {
  const document = initialEditorialDocument(handoff(type));
  return {
    document,
    candidate: materializeEditorial(document),
    taxonomy: bootstrapSnapshot,
    watchProviders: [],
  };
}

describe("editorial research prompts", () => {
  it.each([
    ["MOVIE", "central conflict or situation"],
    ["SERIES", "defining conflict or recurring concept"],
    ["GAME", "describe what the player actually does"],
  ] as const)(
    "uses specific overview guidance for %s in both research tasks",
    (type, phrase) => {
      const c = context(type);
      c.document.source.title.overview = editorialField(
        "This existing provider synopsis stays out of research prompts.",
        c.document.source.title.mappings[0]!,
      );
      c.candidate = materializeEditorial(c.document);
      for (const category of ["overview", "complete"] as const) {
        const prompt = buildResearchPrompt(c, { category });
        expect(prompt).toContain(phrase);
        expect(prompt).toContain("300–650 characters");
        expect(prompt).toContain("citations and research notes outside");
        expect(prompt).not.toContain("This existing provider synopsis");
      }
      const complete = buildResearchPrompt(c, { category: "complete" });
      expect(complete).toContain("Confirmed, Conflicting or Unknown");
      expect(complete).toContain("identify sections still outstanding");
    },
  );

  it("includes only applicable missing-field guidance and respects explicit clears", () => {
    const c = context("GAME");
    c.document.source.franchises = missing;
    c.candidate = materializeEditorial(c.document);
    const unknown = buildResearchPrompt(c, {
      category: "complete",
      scope: "missing",
    });
    expect(unknown).toContain("Approved genres:");
    expect(unknown).toContain("Approved discovery keywords:");
    expect(unknown).toContain("describe what the player actually does");
    expect(unknown).toContain("official classification authorities");
    expect(unknown).toContain("Distinguish confirmed membership");
    expect(unknown).toContain(
      "Separate original and supported audio, interface and subtitles",
    );
    expect(unknown).not.toContain("launch showcases");

    c.document.edits.canonicalTaxonomy = {
      genreIds: ["genres:adventure"],
      keywordIds: [],
      keywordEvidence: [],
    };
    const keywordsOnly = buildResearchPrompt(c, {
      category: "complete",
      scope: "missing",
    });
    expect(keywordsOnly).not.toContain("Approved genres:");
    expect(keywordsOnly).toContain("Approved discovery keywords:");

    c.document.edits.completedSteps = [3, 5];
    c.document.edits.overviewSelection = {
      source: "CUSTOM",
      operationId: null,
    };
    c.document.edits.changes.title = { overview: missing };
    c.candidate = materializeEditorial(c.document);
    const reviewed = buildResearchPrompt(c, {
      category: "complete",
      scope: "missing",
    });
    expect(reviewed).not.toContain("Approved discovery keywords:");
    expect(reviewed).not.toContain("Approved genres:");
    expect(reviewed).not.toContain("describe what the player actually does");
    expect(reviewed).not.toContain("Distinguish confirmed membership");
  });

  it("asks for corroboration and actionable verdicts in both verification prompts", () => {
    const c = context();
    for (const prompt of [
      buildResearchPrompt(c, {
        category: "claim",
        claim: "Runtime is 120 minutes",
      }),
      buildResearchPrompt(c, {
        category: "verify",
        scope: "groups",
        groups: ["identity"],
      }),
    ]) {
      expect(prompt).toContain(
        "Agreement between secondary databases that repeat the same source is insufficient",
      );
      expect(prompt).toContain(
        "Misleading or incomplete, Conflicting, or Unverifiable",
      );
      expect(prompt).toContain(
        "critical errors, minor corrections and unresolved questions",
      );
      expect(prompt).toContain("Keep correct values intact");
    }
  });

  it("defaults availability to India and separates technical language support", () => {
    const c = context("GAME");
    const availability = buildResearchPrompt(c, { category: "availability" });
    expect(availability).toContain('Research region: "India"');
    expect(availability).toContain(
      "storefront purchase from subscription-based play",
    );
    expect(availability).toContain(
      "direct title-specific links and the date checked",
    );
    const languages = buildResearchPrompt(c, {
      category: "technical",
      scope: "languages",
    });
    expect(languages).toContain(
      "audio, interface and subtitles by platform and edition",
    );
    expect(languages).toContain("leave unverified support Unknown");
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "defaults every regional %s task to India while honoring explicit choices",
    (type) => {
      const c = context(type);
      for (const category of ["availability", "release", "ratings"] as const) {
        expect(buildResearchPrompt(c, { category })).toContain(
          'Research region: "India".',
        );
        const custom = buildResearchPrompt(c, { category, regions: "GB" });
        expect(custom).toContain('Research region: "United Kingdom".');
        expect(custom).not.toContain('Research region: "India".');
        if (category !== "availability")
          expect(
            buildResearchPrompt(c, { category, regions: "" }),
          ).not.toContain("Research region:");
        const grouped = buildResearchPrompt(c, {
          category: "complete",
          scope: "groups",
          groups: [category],
        });
        expect(grouped).toContain('Research region: "India".');
      }
      expect(
        buildResearchPrompt(c, { category: "complete", scope: "missing" }),
      ).toContain('Research region: "India".');
      expect(buildResearchPrompt(c, { category: "overview" })).not.toContain(
        "Research region:",
      );
    },
  );
  it("researches official promotional videos across titles and keeps artwork out of research", () => {
    const screen = buildResearchPrompt(context("SERIES"), {
      category: "media",
    });
    expect(screen).toContain("Trailers, Teasers & Announcements");
    expect(screen).toContain("announcement videos and promotional clips");
    expect(screen).toContain("direct official video page");
    const game = buildResearchPrompt(context("GAME"), { category: "media" });
    expect(game).toContain("gameplay reveals and launch showcases");
    const complete = buildResearchPrompt(context("SERIES"), {
      category: "complete",
    });
    for (const prompt of [screen, game, complete])
      expect(prompt).not.toMatch(/posters?|backdrops?|official cover/iu);
  });

  it("requests the official certificate and a mapped TownHawll age rating", () => {
    const movie = buildResearchPrompt(context("MOVIE"), {
      category: "ratings",
      regions: "IN",
    });
    expect(movie).toContain("Official certification, TownHawll age rating");
    expect(movie).toContain("3+, 7+, 13+, 16+, 18+ or Unknown");
    expect(movie).toContain(
      "CBFC: U → 3+, UA7+ → 7+, UA13+ → 13+, UA16+ → 16+, A → 18+",
    );
    expect(movie).not.toContain("UA →");
    expect(movie).not.toContain("ESRB:");
    expect(movie).toContain('Research region: "India"');

    const game = buildResearchPrompt(context("GAME"), {
      category: "ratings",
      regions: "IN",
    });
    expect(game).toContain("ESRB:");
    expect(game).toContain("PEGI:");
    expect(game).not.toContain("CBFC:");
    expect(game).toContain(
      "unsupported label, unknown authority or unresolved conflict must remain Unknown",
    );
  });

  it("includes the applicable catalogue fields and hides irrelevant categories", () => {
    const movie = buildResearchPrompt(context("MOVIE"), {
      category: "complete",
    });
    expect(movie).toContain('"type":"MOVIE"');
    expect(movie).toContain('"originalReleaseYear":2020');
    expect(movie).toContain("runtime by cut");
    expect(movie).toContain("official classification authorities");
    expect(movie).not.toContain("PC requirements");
    expect(availableResearchCategories("MOVIE")).not.toContain("seasons");
    const series = buildResearchPrompt(context("SERIES"), {
      category: "complete",
    });
    expect(series).toContain("average episode runtime");
    expect(series).toContain("first and last air dates");
    expect(availableResearchCategories("SERIES")).toContain("seasons");
    const game = buildResearchPrompt(context("GAME"), { category: "complete" });
    expect(game).toContain("completionist duration");
    expect(game).toContain("developers, publishers");
    expect(game).toContain("exact minimum/recommended PC requirements");
    expect(game).not.toContain("cast and characters");
    expect(availableResearchCategories("GAME")).not.toContain("featured");
    expect(availableResearchCategories("GAME")).toContain("editions");
    expect(
      buildResearchPrompt(context("MOVIE"), { category: "technical" }),
    ).toBe("");
  });

  it("narrows season research without including provider identifiers", () => {
    const c = context("SERIES");
    const source = c.document.source.title.mappings[0]!;
    c.candidate.seasons = editorialField(
      [
        { seasonNumber: 1, name: "The Beginning", id: "123" },
        { seasonNumber: 2, name: "The Return", id: "PROVIDER-SECRET-ID" },
      ].map(({ seasonNumber, name, id }) => ({
        seasonNumber,
        name,
        identity: { provider: "TMDB", entity: "season", id } as const,
        seriesIdentity: c.candidate.title.identity,
        provenance: source,
        airDate: { state: "missing", reason: "NOT_PROVIDED" } as const,
        episodeCount: editorialField(8, source),
        media: { state: "missing", reason: "NOT_PROVIDED" } as const,
      })),
      source,
    );
    const prompt = buildResearchPrompt(c, {
      category: "seasons",
      scope: "selected",
      seasons: [2],
    });
    expect(prompt).toContain('"seasonNumber":2,"name":"The Return"');
    expect(prompt).toContain("documented durations");
    expect(prompt).not.toContain("The Beginning");
    expect(prompt).not.toContain("PROVIDER-SECRET-ID");
    expect(
      buildResearchPrompt(c, { category: "seasons", scope: "selected" }),
    ).toBe("");
    expect(
      buildResearchPrompt(c, { category: "seasons", scope: "series" }),
    ).toContain("Keep the answer at series level");
  });

  it("uses only approved applicable taxonomy values for the selected scope", () => {
    const c = context();
    const prompt = buildResearchPrompt(c, {
      category: "taxonomy",
      scope: "genres",
    });
    expect(prompt).toContain("Approved genres:");
    expect(prompt).toContain("Drama");
    expect(prompt).not.toContain("Action RPG");
    expect(prompt).not.toContain("Approved discovery keywords:");
    const keywords = buildResearchPrompt(c, {
      category: "taxonomy",
      scope: "keywords",
    });
    expect(keywords).toContain("Approved discovery keywords:");
    expect(keywords).not.toContain("Approved genres:");
    expect(keywords).not.toMatch(/\b(?:Betrayal|Class Conflict|Yaoi|Yuri)\b/u);
    expect(keywords).not.toContain("fixture_");
    expect(
      buildResearchPrompt(
        { ...c, taxonomy: { version: "", terms: [] } },
        { category: "taxonomy" },
      ),
    ).toBe("");
  });

  it("includes exact current values only for verification, excluding unrelated fields and operational data", () => {
    const c = context();
    const source = c.document.source.title.mappings[0]!;
    c.document.edits.changes.title = {
      overview: editorialField("Exact manually edited overview", source),
    };
    c.document.edits.duplicateResolution = {
      fingerprint: "f".repeat(64),
      reason: "Confidential internal note.",
    };
    c.document.source.title.overview = editorialField(
      "Upstream placeholder plot",
      source,
    );
    c.document.source.title.mappings[0] = {
      ...source,
      sourceUrl: "https://example.com/?access_token=PRIVATE-CREDENTIAL",
    };
    c.candidate = materializeEditorial(c.document);
    const research = buildResearchPrompt(c, { category: "overview" });
    const verify = buildResearchPrompt(c, {
      category: "verify",
      scope: "groups",
      groups: ["overview"],
    });
    expect(research).toContain("independent, live web searches");
    expect(research).not.toContain("Exact manually edited overview");
    expect(verify).toContain('"overview": "Exact manually edited overview"');
    expect(verify).not.toContain("originalTitle");
    for (const prompt of [
      research,
      verify,
      buildResearchPrompt(c, { category: "verify" }),
    ]) {
      expect(prompt).not.toContain("Confidential internal note");
      expect(prompt).not.toContain("PRIVATE-CREDENTIAL");
      expect(prompt).not.toContain("Upstream placeholder plot");
    }
    expect(
      buildResearchPrompt(c, {
        category: "claim",
        claim: "The movie is 120 minutes long.",
      }),
    ).toContain('Claim to verify: "The movie is 120 minutes long."');
    expect(buildResearchPrompt(c, { category: "claim", claim: " " })).toBe("");
  });

  it("identifies people by exact title credit and limits featured research to the chosen batch", () => {
    const document = initialEditorialDocument(
      contributorHandoff("MOVIE", [
        {
          id: "900001",
          name: "Alex Doe",
          job: null,
          type: "CAST",
          character: "The pilot",
        },
        { id: "900002", name: "Alex Doe", job: "Director" },
        ...Array.from({ length: 6 }, (_, index) => ({
          id: String(900003 + index),
          name: "Crew " + index,
          job: "Writer",
        })),
      ]),
    );
    document.edits.featuredCrew = document.source.people
      .slice(1)
      .map(({ identity }) => identity);
    const c = {
      ...context(),
      document,
      candidate: materializeEditorial(document),
    };
    const people = researchPeople(c, false);
    const individually = buildResearchPrompt(c, {
      category: "person",
      people: [people[0]!.key],
    });
    expect(individually).toContain("Alex Doe — Cast (The pilot)");
    expect(individually).not.toContain("Alex Doe — Director");
    expect(individually).not.toContain("900001");
    const batch = buildResearchPrompt(c, { category: "featured", batch: 1 });
    expect(batch).toContain("Crew 5");
    expect(batch).not.toContain("The pilot");
    for (const prompt of [individually, batch]) {
      expect(prompt).toContain("Verify each person's identity");
      expect(prompt).toContain("meaningful career progression");
      expect(prompt).toContain("For each person, list direct source URLs");
      expect(prompt).toContain(
        "Do not invent milestones, awards, collaborations",
      );
    }
    expect(
      buildResearchPrompt(c, {
        category: "featured",
        scope: "selected",
        people: [people[1]!.key],
      }),
    ).toContain("Alex Doe — Director");
  });

  it("verifies selected legal access records without exporting credential-bearing links", () => {
    const c = context();
    c.watchProviders = [{ id: "internal-watch-provider-id", name: "YouTube" }];
    c.document.edits.manualWatchProviders = [
      {
        watchProviderId: "internal-watch-provider-id",
        accessType: "BUY",
        regionCode: "IN",
        watchUrl: "https://www.youtube.com/watch?v=abcdefghijk",
      },
      {
        watchProviderId: "internal-watch-provider-id",
        accessType: "RENT",
        regionCode: "IN",
        watchUrl: "https://www.youtube.com/watch?access_token=private-value",
      },
    ];
    const prompt = buildResearchPrompt(c, {
      category: "verify",
      scope: "groups",
      groups: ["availability"],
    });
    expect(prompt).toContain("https://www.youtube.com/watch?v=abcdefghijk");
    expect(prompt).toContain('"access": "RENT"');
    expect(prompt).not.toContain("private-value");
    expect(prompt).not.toContain("internal-watch-provider-id");
    expect(
      buildResearchPrompt(c, {
        category: "verify",
        scope: "groups",
        groups: ["overview"],
      }),
    ).toBe("");
  });

  it("supports regional and technical scope and handles missing identity safely", () => {
    const c = context("GAME");
    const availability = buildResearchPrompt(c, {
      category: "availability",
      regions: "IN",
      platform: "PlayStation 5",
      access: "Subscription",
    });
    expect(availability).toContain('Research region: "India"');
    expect(availability).toContain('"PlayStation 5"');
    expect(availability).toContain('"Subscription"');
    const pc = buildResearchPrompt(c, {
      category: "technical",
      scope: "pc",
      platform: "PlayStation 5",
    });
    expect(pc).toContain("only minimum and recommended PC system requirements");
    expect(pc).not.toContain("PlayStation");
    expect(
      buildResearchPrompt(c, { category: "complete", scope: "missing" }),
    ).toContain("Research only these missing or uncertain editorial fields");
    c.document.edits.canonical.title = " ";
    expect(buildResearchPrompt(c, { category: "overview" })).toBe("");
  });
});
