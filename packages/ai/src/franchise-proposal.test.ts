import { describe, expect, it } from "vitest";
import {
  initialEditorialDocument,
  editorialField,
} from "@townhawll/content/editorial";
import { handoff } from "../../content/src/editorial/fixtures.ts";
import { editorialTasks, resolveEnrichmentTask } from "./tasks.ts";
import {
  franchiseMessages,
  validateFranchiseProposal,
  type FranchiseSuggestion,
} from "./franchise-proposal.ts";

describe("explicit franchise research", () => {
  const task = editorialTasks.FRANCHISE_DISCOVERY;
  const document = initialEditorialDocument(handoff("MOVIE"));
  const provenance = document.source.title.mappings[0]!;
  document.source.franchises = editorialField(
    [
      {
        identity: { provider: "TMDB", entity: "collection", id: "448150" },
        name: "Deadpool Collection",
        provenance,
      },
    ],
    provenance,
  );
  const operation = {
    task: task.task,
    outputContract: task.id,
    promptVersion: task.promptVersion,
    policyVersion: task.policyVersion,
  };
  it("resolves only the independent task contract", () => {
    expect(resolveEnrichmentTask(operation)).toBe(task);
    expect(
      resolveEnrichmentTask({ ...operation, task: "OVERVIEW_GENRES" }),
    ).toBeNull();
  });
  it("withholds repeated groups, accepts uncertainty and rejects invented identity payloads", () => {
    const suggestion = (
      name: string,
      scope: FranchiseSuggestion["scope"],
    ): FranchiseSuggestion => ({
      name,
      scope,
      rationale: "This is a grouping for editorial research.",
    });
    const mcu = suggestion("Marvel Cinematic Universe", "CONTINUITY");
    expect(
      validateFranchiseProposal(
        {
          spinOffs: [],
          suggestions: [
            suggestion("Deadpool Film Series", "SUBSERIES"),
            mcu,
            suggestion("marvel cinematic universe", "CONTINUITY"),
          ],
        },
        document,
      ),
    ).toEqual({ suggestions: [mcu], spinOffs: [] });
    expect(
      validateFranchiseProposal({ suggestions: [], spinOffs: [] }, document),
    ).toEqual({
      suggestions: [],
      spinOffs: [],
    });
    expect(
      task.schema.safeParse({
        suggestions: [],
        spinOffs: [],
        franchiseId: "invented",
      }).success,
    ).toBe(false);
  });
  it.each([
    [
      "MOVIE",
      "Iron Man",
      "marvel cinematic universe (mcu)",
      "Marvel Cinematic Universe",
      "CONTINUITY",
    ],
    [
      "SERIES",
      "The Last of Us",
      "based on video game",
      "The Last of Us",
      "PROPERTY",
    ],
  ] as const)(
    "keeps grounded input hints for %s %s",
    (type, title, keyword, name, scope) => {
      const draft = initialEditorialDocument(handoff(type));
      draft.source.title.title = title;
      const mapping = draft.source.title.mappings[0]!;
      draft.source.keywords = editorialField(
        [
          {
            identity: { provider: "TMDB", entity: "keyword", id: "10" },
            name: keyword,
            provenance: mapping,
          },
        ],
        mapping,
      );
      if (type === "MOVIE")
        draft.source.franchises = editorialField(
          [
            {
              identity: {
                provider: "TMDB",
                entity: "collection",
                id: "131292",
              },
              name: "Iron Man Collection",
              provenance: mapping,
            },
          ],
          mapping,
        );
      const input = franchiseMessages(draft)[1]!.content;
      expect(input).toContain(
        type === "MOVIE" ? keyword : '"basedOnVideoGame":true',
      );
      const lead = {
        name,
        scope,
        rationale: "This title belongs to the named property or continuity.",
      };
      const modelLead =
        scope === "CONTINUITY"
          ? { ...lead, name: `${lead.name} (Phase One)` }
          : lead;
      expect(
        validateFranchiseProposal(
          { suggestions: [modelLead], spinOffs: [] },
          draft,
        ),
      ).toEqual({ suggestions: type === "MOVIE" ? [] : [lead], spinOffs: [] });
    },
  );
  it.each([
    ["MOVIE", "460465", "Mortal Kombat (arcade game)", "THIS_IS_SPIN_OFF_OF"],
    ["GAME", "239392", "Mortal Kombat: Onslaught", "SPIN_OFF_OF_THIS"],
  ] as const)(
    "withholds unsupported directed game leads for %s %s",
    (type, id, title, direction) => {
      const draft = initialEditorialDocument(handoff(type, id));
      expect(
        validateFranchiseProposal(
          {
            suggestions: [],
            spinOffs: [
              {
                title,
                type: "GAME",
                year: 2023,
                direction,
                rationale: "It shares the same brand and characters.",
              },
            ],
          },
          draft,
        ).spinOffs,
      ).toEqual([]);
    },
  );
  it("withholds an imprint and a provider-derived continuity from AI leads", () => {
    const draft = initialEditorialDocument(handoff("MOVIE", "533535"));
    const mapping = draft.source.title.mappings[0]!;
    draft.source.keywords = editorialField(
      [
        {
          identity: { provider: "TMDB", entity: "keyword", id: "10" },
          name: "Marvel Cinematic Universe (MCU)",
          provenance: mapping,
        },
      ],
      mapping,
    );
    expect(
      validateFranchiseProposal(
        {
          spinOffs: [],
          suggestions: [
            {
              name: "Marvel Comics",
              scope: "PROPERTY",
              rationale: "Both characters are from a major comics publisher.",
            },
            {
              name: "Marvel Cinematic Universe",
              scope: "CONTINUITY",
              rationale: "The provider names this shared universe.",
            },
          ],
        },
        draft,
      ).suggestions,
    ).toEqual([]);
  });
  it("retains a spin-off outside a collection even when there are no new franchise groups", () => {
    const toyStory = initialEditorialDocument(handoff("MOVIE", "862"));
    toyStory.source.title.title = "Toy Story";
    toyStory.source.franchises = editorialField(
      [
        {
          identity: { provider: "TMDB", entity: "collection", id: "10194" },
          name: "Toy Story Collection",
          provenance: toyStory.source.title.mappings[0]!,
        },
      ],
      toyStory.source.title.mappings[0]!,
    );
    const lightyear = {
      title: "Lightyear",
      type: "MOVIE",
      year: 2022,
      direction: "SPIN_OFF_OF_THIS",
      rationale: "A standalone origin story for Buzz Lightyear.",
    };
    expect(
      validateFranchiseProposal(
        {
          suggestions: [],
          spinOffs: [
            lightyear,
            { ...lightyear, title: "LIGHTYEAR" },
            { ...lightyear, title: "Toy Story" },
            {
              ...lightyear,
              title: "Toy Story 2",
              rationale:
                "The sequel continues the main series after Toy Story.",
            },
          ],
        },
        toyStory,
      ),
    ).toEqual({ suggestions: [], spinOffs: [lightyear] });
  });
});
