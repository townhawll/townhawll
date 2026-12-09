import { describe, expect, it } from "vitest";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import {
  availableFeaturedCrew,
  recommendFeaturedCrew,
  recommendFeaturedCast,
  availableFeaturedCast,
} from "./contributors.ts";
import { contributorHandoff } from "./contributors.fixtures.ts";
import {
  initialEditorialDocument,
  materializeEditorial,
  currentEditorialEdits,
  validateEditorialEdits,
  editorialField,
  withEditorialPerson,
  missing,
} from "./document.ts";
import { editorialDocumentSchema } from "./contracts.ts";

const ids = (source: ReturnType<typeof contributorHandoff>) =>
  recommendFeaturedCrew(source.candidate).recommendations.map(
    (row) => row.person.identity.id,
  );
describe("provider-credit featured crew", () => {
  it("allows the same verified person in cast and crew without collapsing their roles", () => {
    const source = contributorHandoff("MOVIE", [
      { id: "1", job: "Director" },
      { id: "1", job: null, type: "CAST", character: "Lead", order: 0 },
    ]);
    const document = initialEditorialDocument(source);
    expect(document.edits.featuredCast).toEqual(document.edits.featuredCrew);
    expect(
      validateEditorialEdits(document, document.edits).featuredCast,
    ).toHaveLength(1);
    expect(
      recommendFeaturedCast(source.candidate).recommendations[0]!.credits[0]!
        .characterName,
    ).toBe("Lead");
    expect(
      recommendFeaturedCrew(source.candidate).recommendations[0]!.credits[0]!
        .job,
    ).toBe("Director");
  });
  it("uses movie billing, stable provider ties and unique identities while retaining every character", () => {
    const source = contributorHandoff("MOVIE", [
      { id: "9", job: null, type: "CAST", order: 99 },
      { id: "3", job: null, type: "CAST", order: null },
      { id: "2", job: null, type: "CAST", order: 1 },
      { id: "1", job: null, type: "CAST", order: 0, character: "Lead" },
      { id: "1", job: null, type: "CAST", order: 7, character: "Another role" },
      { id: "4", job: null, type: "CAST", order: null },
    ]);
    const result = recommendFeaturedCast(source.candidate);
    expect(result.recommendations.map((row) => row.person.identity.id)).toEqual(
      ["1", "2", "9", "3", "4"],
    );
    expect(
      result.recommendations[0]!.credits.map((row) => row.characterName),
    ).toEqual(["Lead", "Another role"]);
    expect(result).toEqual(recommendFeaturedCast(source.candidate));
    expect(
      materializeEditorial(initialEditorialDocument(source)).credits,
    ).toEqual(source.candidate.credits);
  });
  it.each([
    ["MOVIE", 12],
    ["SERIES", 15],
  ] as const)(
    "bounds the automatic %s cast shortlist while leaving every credited person available",
    (type, maximum) => {
      const source = contributorHandoff(
        type,
        Array.from({ length: 30 }, (_, index) => ({
          id: String(index + 1),
          job: null,
          type: "CAST",
          order: index,
        })),
      );
      expect(
        recommendFeaturedCast(source.candidate).recommendations,
      ).toHaveLength(maximum);
      expect(availableFeaturedCast(source.candidate)).toHaveLength(30);
    },
  );
  it("balances longest supported series role participation with billing, never summing characters", () => {
    const source = contributorHandoff("SERIES", [
      { id: "1", job: null, type: "CAST", order: 0, episodes: 1 },
      { id: "2", job: null, type: "CAST", order: 500, episodes: 10 },
      ...Array.from({ length: 20 }, (_, index) => ({
        id: "3",
        job: null,
        type: "CAST" as const,
        order: 1000,
        episodes: 1,
        character: `Voice ${index}`,
      })),
    ]);
    if (source.candidate.title.type !== "SERIES")
      throw new Error("Expected series");
    source.candidate.title.metadata.numberOfEpisodes = editorialField(
      10,
      source.candidate.title.mappings[0]!,
    );
    const result = recommendFeaturedCast(source.candidate);
    expect(result.recommendations.map((row) => row.person.identity.id)).toEqual(
      ["2", "1", "3"],
    );
    expect(result.recommendations[2]!.credits).toHaveLength(20);
  });
  it("falls back to billing with missing or impossible participation and ignores mismatched source identities", () => {
    const source = contributorHandoff("SERIES", [
      { id: "1", job: null, type: "CAST", order: 0, episodes: 999 },
      { id: "2", job: null, type: "CAST", order: 1 },
      { id: "3", job: null, type: "CAST", order: 2, episodes: 2 },
    ]);
    if (source.candidate.title.type !== "SERIES")
      throw new Error("Expected series");
    source.candidate.title.metadata.numberOfEpisodes = editorialField(
      10,
      source.candidate.title.mappings[0]!,
    );
    expect(
      recommendFeaturedCast(source.candidate).recommendations.map(
        (row) => row.person.identity.id,
      ),
    ).toEqual(["1", "2", "3"]);
    expect(recommendFeaturedCast(source.candidate).warnings).toHaveLength(1);
    if (source.candidate.credits.state !== "known")
      throw new Error("Expected credits");
    source.candidate.credits.value[0]!.provenance = {
      ...source.candidate.title.mappings[0]!,
      identity: { provider: "TMDB", entity: "series", id: "999" },
    };
    source.candidate.people = source.candidate.people.filter(
      (person) => person.identity.id !== "2",
    );
    expect(
      recommendFeaturedCast(source.candidate).recommendations.map(
        (row) => row.person.identity.id,
      ),
    ).toEqual(["3"]);
  });
  it("uses a consistent person total across alias credits and ignores contradictory or impossible totals", () => {
    const source = contributorHandoff("SERIES", [
      {
        id: "1",
        job: null,
        type: "CAST",
        order: 3,
        episodes: 17,
        seriesEpisodes: 42,
        character: "Eleven",
      },
      {
        id: "1",
        job: null,
        type: "CAST",
        order: 3,
        episodes: 25,
        seriesEpisodes: 42,
        character: "Eleven / Jane Hopper",
      },
      { id: "2", job: null, type: "CAST", order: 5, episodes: 40 },
      {
        id: "3",
        job: null,
        type: "CAST",
        order: 1,
        episodes: 9,
        seriesEpisodes: 99,
      },
      {
        id: "3",
        job: null,
        type: "CAST",
        order: 1,
        episodes: 9,
        seriesEpisodes: 41,
      },
      {
        id: "4",
        job: null,
        type: "CAST",
        order: 2,
        episodes: 15,
        seriesEpisodes: 12,
      },
    ]);
    if (source.candidate.title.type !== "SERIES")
      throw Error("Expected series");
    source.candidate.title.metadata.numberOfEpisodes = editorialField(
      42,
      source.candidate.title.mappings[0]!,
    );
    const ranked = recommendFeaturedCast(source.candidate).recommendations;
    expect(ranked.map(({ person }) => person.identity.id)).toEqual([
      "1",
      "2",
      "4",
      "3",
    ]);
    expect(ranked.map(({ reason }) => reason)).toEqual([
      "42 credited episodes (provider person total) balanced with provider billing.",
      "40 credited episodes (longest credited role) balanced with provider billing.",
      "15 credited episodes (longest credited role) balanced with provider billing.",
      "9 credited episodes (longest credited role) balanced with provider billing.",
    ]);
    expect(
      ranked[0]?.credits.map(({ characterName }) => characterName),
    ).toEqual(["Eleven", "Eleven / Jane Hopper"]);
  });
  it.each([
    [
      16,
      [
        { order: 1, episodes: 16 },
        { order: 164, episodes: 12 },
        { order: 2, episodes: 9 },
      ],
    ],
    [
      186,
      [
        { order: 0, episodes: 140 },
        { order: 1, episodes: 186 },
        { order: 2, episodes: 186 },
      ],
    ],
  ])(
    "balances lead billing and strong participation on a %i-episode series",
    (total, cast) => {
      const source = contributorHandoff(
        "SERIES",
        cast.map(({ order, episodes }, i) => ({
          id: String(i + 1),
          job: null,
          type: "CAST",
          order,
          episodes,
          seriesEpisodes: episodes,
        })),
      );
      if (source.candidate.title.type !== "SERIES")
        throw Error("Expected series");
      source.candidate.title.metadata.numberOfEpisodes = editorialField(
        total,
        source.candidate.title.mappings[0]!,
      );
      expect(
        recommendFeaturedCast(source.candidate).recommendations.map(
          ({ person }) => person.identity.id,
        ),
      ).toEqual(["1", "2", "3"]);
    },
  );
  it("prioritizes movie directors and primary writers, retaining distinct roles and full cast", () => {
    const source = contributorHandoff("MOVIE", [
      { id: "3", job: "Executive Producer" },
      { id: "5", job: "Story" },
      { id: "2", job: "Writer" },
      { id: "1", job: "Director" },
      { id: "6", job: "Screenplay" },
      { id: "1", job: "Writer" },
      { id: "4", job: null, type: "CAST" },
    ]);
    expect(ids(source)).toEqual(["1", "6", "2"]);
    const document = initialEditorialDocument(source);
    expect(materializeEditorial(document).credits).toEqual(
      source.candidate.credits,
    );
    expect(
      recommendFeaturedCrew(source.candidate).recommendations[0]!.credits.map(
        (row) => row.job,
      ),
    ).toEqual(["Director", "Writer"]);
  });
  it("keeps all co-directors and co-writers beyond the soft maximum, without filling missing slots", () => {
    const source = contributorHandoff(
      "MOVIE",
      [
        "Director",
        "Co-Director",
        "Screenplay",
        "Screenwriter",
        "Teleplay",
        "Writer",
      ].map((job, index) => ({ id: String(index + 1), job })),
    );
    expect(ids(source)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(recommendFeaturedCrew(source.candidate).warnings).toHaveLength(1);
    expect(ids(contributorHandoff("MOVIE", []))).toEqual([]);
    expect(
      ids(
        contributorHandoff("MOVIE", [
          { id: "1", job: "Director of Photography" },
          { id: "2", job: null },
        ]),
      ),
    ).toEqual([]);
  });
  it("uses story only without primary writing credits", () => {
    expect(
      ids(contributorHandoff("MOVIE", [{ id: "1", job: "Original Story" }])),
    ).toEqual(["1"]);
    expect(
      ids(
        contributorHandoff("MOVIE", [
          { id: "1", job: "Story" },
          { id: "2", job: "Screenplay" },
        ]),
      ),
    ).toEqual(["2"]);
  });
  it("breaks role ties by provider credit order, without using earlier unrelated jobs", () => {
    const source = contributorHandoff("MOVIE", [
      { id: "1", job: "Producer" },
      { id: "2", job: "Director" },
      { id: "1", job: "Director" },
      { id: "2", job: "Screenplay" },
    ]);
    expect(ids(source)).toEqual(["2", "1"]);
    expect(recommendFeaturedCrew(source.candidate)).toEqual(
      recommendFeaturedCrew(source.candidate),
    );
  });
  it("prioritizes verified series creators/showrunners, with explicit head writers and no producer inference", () => {
    const source = contributorHandoff("SERIES", [
      { id: "5", job: "Executive Producer" },
      { id: "3", job: "Director", episodes: 100 },
      { id: "2", job: "Showrunner" },
      { id: "1", job: "Creator", type: "CREATOR" },
      { id: "6", job: "Head Writer" },
      { id: "1", job: "Writer" },
    ]);
    expect(ids(source)).toEqual(["1", "2", "6"]);
    expect(
      ids(
        contributorHandoff(
          "SERIES",
          [1, 2, 3, 4].map((id) => ({
            id: String(id),
            job: "Creator",
            type: "CREATOR",
          })),
        ),
      ),
    ).toEqual(["1", "2", "3", "4"]);
  });
  it("uses explicit series direction or conservative known coverage, never sums episodes", () => {
    expect(
      ids(
        contributorHandoff("SERIES", [
          { id: "1", job: "Series Director" },
          { id: "2", job: "Writer" },
        ]),
      ),
    ).toEqual(["1"]);
    const source = contributorHandoff("SERIES", [
      { id: "1", job: "Writer", episodes: 7 },
      { id: "2", job: "Director", episodes: 10 },
      { id: "3", job: "Writer", episodes: 1 },
      { id: "4", job: "Writer", episodes: 999 },
    ]);
    expect(ids(source)).toEqual([]);
    if (source.candidate.title.type !== "SERIES")
      throw new Error("Expected series fixture");
    source.candidate.title.metadata.numberOfEpisodes = editorialField(
      10,
      source.candidate.title.mappings[0]!,
    );
    expect(ids(source)).toEqual(["1"]);
    expect(
      recommendFeaturedCrew(source.candidate).recommendations[0]!.reason,
    ).toContain("7/10");
    source.candidate.credits = editorialField(
      [
        {
          ...availableFeaturedCrew(source.candidate)[1]!.credits[0]!,
          episodeCount: 8,
        },
      ],
      source.candidate.title.mappings[0]!,
    );
    expect(ids(source)).toEqual(["2"]);
    source.candidate.credits = editorialField(
      [
        {
          ...availableFeaturedCrew(source.candidate)[0]!.credits[0]!,
          job: "Writer",
          episodeCount: 3,
        },
        {
          ...availableFeaturedCrew(source.candidate)[0]!.credits[0]!,
          job: "Screenplay",
          episodeCount: 3,
        },
      ],
      source.candidate.title.mappings[0]!,
    );
    expect(ids(source)).toEqual([]);
  });
  it("requires existing provider-qualified people and title-specific provenance", () => {
    const source = contributorHandoff();
    source.candidate.people = source.candidate.people.filter(
      (person) => person.identity.id !== "2",
    );
    if (source.candidate.credits.state !== "known")
      throw new Error("Expected credits");
    source.candidate.credits.value[0]!.provenance = {
      ...source.candidate.title.mappings[0]!,
      identity: { provider: "TMDB", entity: "movie", id: "999" },
    };
    expect(ids(source)).toEqual([]);
    const document = initialEditorialDocument(contributorHandoff());
    for (const featuredCast of [
      [document.source.people[0]!.identity],
      [{ provider: "TMDB", entity: "person", id: "999" }],
      [
        document.source.people[3]!.identity,
        document.source.people[3]!.identity,
      ],
      [{ provider: "TMDB", entity: "movie", id: "4" }],
    ])
      expect(() =>
        validateEditorialEdits(document, { ...document.edits, featuredCast }),
      ).toThrow();
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        featuredCrew: [{ provider: "TMDB", entity: "person", id: "999" }],
      }),
    ).toThrow();
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        featuredCrew: [{ provider: "IGDB", entity: "company", id: "1" }],
      }),
    ).toThrow();
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        featuredCrew: [
          document.source.people[0]!.identity,
          document.source.people[0]!.identity,
        ],
      }),
    ).toThrow();
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        featuredCrew: [document.source.people[3]!.identity],
      }),
    ).toThrow();
    expect(providerIdentityKey(document.source.people[0]!.identity)).not.toBe(
      providerIdentityKey({ provider: "TMDB", entity: "movie", id: "1" }),
    );
  });
  it("preserves reordering, manual additions, explicit empty choices, legacy drafts and person refreshes", () => {
    const document = initialEditorialDocument(contributorHandoff());
    const identities = document.source.people.map((person) => person.identity);
    document.edits.featuredCrew = [identities[2]!, identities[0]!];
    document.edits.featuredCast = [identities[3]!];
    const restored = editorialDocumentSchema.parse(
      JSON.parse(JSON.stringify(document)),
    );
    expect(
      validateEditorialEdits(restored, restored.edits).featuredCrew,
    ).toEqual(document.edits.featuredCrew);
    expect(currentEditorialEdits(restored).featuredCrew).toEqual(
      document.edits.featuredCrew,
    );
    expect(
      validateEditorialEdits(restored, restored.edits).featuredCast,
    ).toEqual(document.edits.featuredCast);
    expect(
      withEditorialPerson(restored, {
        person: { ...restored.source.people[0]!, biography: missing },
        existingPersonId: null,
      }).edits.featuredCrew,
    ).toEqual(document.edits.featuredCrew);
    document.edits.featuredCrew = [];
    document.edits.featuredCast = [];
    expect(currentEditorialEdits(document).featuredCrew).toEqual([]);
    expect(currentEditorialEdits(document).featuredCast).toEqual([]);
    delete document.edits.featuredCrew;
    delete document.edits.featuredCast;
    expect(
      currentEditorialEdits(editorialDocumentSchema.parse(document))
        .featuredCast,
    ).toBeUndefined();
    expect(
      currentEditorialEdits(editorialDocumentSchema.parse(document))
        .featuredCrew,
    ).toBeUndefined();
  });
  it("does not infer game contributors or alter company/cast data", () => {
    const source = contributorHandoff("GAME"),
      document = initialEditorialDocument(source);
    expect(ids(source)).toEqual([]);
    expect(document.edits.featuredCrew).toBeUndefined();
    expect(document.edits.featuredCast).toBeUndefined();
    expect(recommendFeaturedCast(source.candidate).recommendations).toEqual([]);
    expect(materializeEditorial(document).credits).toEqual(
      source.candidate.credits,
    );
    expect(materializeEditorial(document).companies).toEqual(
      source.candidate.companies,
    );
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        featuredCrew: [source.candidate.people[0]!.identity],
      }),
    ).toThrow();
  });
});
