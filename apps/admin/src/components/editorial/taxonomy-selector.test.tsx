import { bootstrapSnapshot } from "../../../../../packages/content/src/taxonomy/fixtures.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TaxonomySelector } from "./taxonomy-selector";
import {
  emptyTaxonomySelection,
  toggleTaxonomySelection,
  searchTaxonomy,
  approvedKeywords,
  type CanonicalTaxonomySelection,
} from "@townhawll/content/taxonomy";
import { handoff } from "../../../../../packages/content/src/editorial/fixtures.ts";

const props = {
  terms: bootstrapSnapshot.terms,
  kind: "keywords" as const,
  type: "SERIES" as const,
  selection: emptyTaxonomySelection(),
  references: [],
  adminConfirmedAnime: false,
  onChange: vi.fn(),
};
describe("approved editorial taxonomy UI", () => {
  it("browses canonical genres and retains selected names for older catalogue records", () => {
    const genre = bootstrapSnapshot.terms.find(
      ({ id }) => id === "genres:action",
    )!;
    const html = renderToStaticMarkup(
      <TaxonomySelector
        kind="genres"
        type="MOVIE"
        terms={bootstrapSnapshot.terms}
        adminConfirmedAnime={false}
        catalogue={{
          selected: [
            { id: genre.databaseId, name: genre.name },
            { id: "old-genre-id", name: "Old genre label" },
          ],
          disabled: false,
          onToggle: vi.fn(),
        }}
      />,
    );
    expect(html).toContain('aria-label="Action selected"');
    expect(html).toContain('aria-label="Add Adventure"');
    expect(html).toContain('aria-label="Remove Old genre label"');
    expect(html).not.toContain("Provider genre matches");
    expect(html).not.toContain("<form");
  });

  it("separates final selections, future AI, provider matches and fixed search", () => {
    const html = renderToStaticMarkup(<TaxonomySelector {...props} />);
    expect(html).toContain("Final selected keywords");
    expect(html).toContain("No keywords selected");
    expect(html).toContain("AI suggested keywords");
    expect(html).toContain(
      "AI suggestions are not configured for this taxonomy.",
    );
    expect(html).toContain("Provider keyword matches");
    expect(html).toContain("No matching approved keywords");
    expect(html).toContain("TownHawll fixed discovery keywords");
    expect(html).toContain('placeholder="Search keywords…"');
    expect(html).not.toContain('aria-label="Add Betrayal"');
    expect(html).not.toContain('aria-label="Add Class Conflict"');
    expect(html).not.toContain('aria-label="Add RPG"');
  });
  it("shows provider alias matches as unverified suggestions without selecting them", () => {
    const provenance = handoff().candidate.title.mappings[0]!;
    const html = renderToStaticMarkup(
      <TaxonomySelector
        {...props}
        references={[
          {
            identity: { provider: "TMDB", entity: "keyword", id: "1" },
            name: "espionage",
            provenance,
          },
          {
            identity: { provider: "TMDB", entity: "keyword", id: "2" },
            name: "betrayal",
            provenance,
          },
          {
            identity: { provider: "TMDB", entity: "keyword", id: "3" },
            name: "unmapped obscure provider term",
            provenance,
          },
        ]}
      />,
    );
    expect(html).toContain("TMDB: espionage");
    expect(html).toContain("Label matches only. Review before adding.");
    expect(html).toContain('aria-label="Add Spy"');
    expect(html).not.toContain('aria-label="Remove Spy"');
    expect(html).not.toContain("unmapped obscure provider term");
  });
  it("reflects canonical add/remove state with accessible chips and duplicate prevention", () => {
    let selection: CanonicalTaxonomySelection = toggleTaxonomySelection(
      props.selection,
      "keywords",
      "keywords:espionage",
    );
    let html = renderToStaticMarkup(
      <TaxonomySelector {...props} selection={selection} />,
    );
    expect(html).toContain('aria-label="Remove Spy"');
    expect(html).toMatch(
      /<button(?=[^>]*aria-label="Spy selected")(?=[^>]*disabled="")[^>]*>/,
    );
    selection = toggleTaxonomySelection(
      selection,
      "keywords",
      "keywords:espionage",
    );
    html = renderToStaticMarkup(
      <TaxonomySelector {...props} selection={selection} />,
    );
    expect(html).not.toContain('aria-label="Remove Spy"');
    expect(html).toContain('aria-label="Add Spy"');
  });
  it("restricts conditional provider suggestions until anime is explicitly confirmed", () => {
    const provenance = handoff().candidate.title.mappings[0]!;
    const references = [
      {
        identity: { provider: "TMDB", entity: "keyword", id: "1" } as const,
        name: "boys-love",
        provenance,
      },
    ];
    const html = renderToStaticMarkup(
      <TaxonomySelector {...props} references={references} />,
    );
    expect(html).toContain("Confirm anime in Basics to select.");
    expect(html).toMatch(
      /<button(?=[^>]*aria-label="Add Yaoi")(?=[^>]*disabled="")[^>]*>/,
    );
    const enabled = renderToStaticMarkup(
      <TaxonomySelector
        {...props}
        references={references}
        adminConfirmedAnime
      />,
    );
    expect(enabled).toContain("Explicit source classification required.");
    expect(enabled).not.toMatch(
      /<button(?=[^>]*aria-label="Add Yaoi")(?=[^>]*disabled="")[^>]*>/,
    );
  });
  it("searches beyond the initial visible page and returns no results for unsupported queries", () => {
    expect(
      searchTaxonomy(
        approvedKeywords("GAME", bootstrapSnapshot.terms),
        "dungeon crawler",
      ).map((t) => t.id),
    ).toEqual(["keywords:dungeon-crawler"]);
    expect(
      searchTaxonomy(
        approvedKeywords("MOVIE", bootstrapSnapshot.terms),
        "roguelite",
      ),
    ).toEqual([]);
    expect(
      searchTaxonomy(
        approvedKeywords("SERIES", bootstrapSnapshot.terms),
        "betrayal",
      ),
    ).toEqual([]);
  });
});

it("retains renamed/retired selections visibly with a removal action", () => {
  const term = bootstrapSnapshot.terms.find(
    (t) => t.id === "keywords:espionage",
  )!;
  const html = renderToStaticMarkup(
    <TaxonomySelector
      {...props}
      terms={[{ ...term, name: "Renamed Spy", status: "RETIRED" }]}
      selection={{
        ...emptyTaxonomySelection(),
        keywordIds: ["keywords:espionage"],
      }}
    />,
  );
  expect(html).toContain("Renamed Spy");
  expect(html).toContain("Retired or unavailable");
  expect(html).toContain('aria-label="Remove Renamed Spy"');
  expect(html).not.toContain('aria-label="Add Renamed Spy"');
});

it("renders newly approved database vocabulary without bootstrap changes", () => {
  const term = {
    ...bootstrapSnapshot.terms.find((t) => t.id === "keywords:espionage")!,
    id: "keywords:new-database-term",
    name: "New database term",
    slug: "new-database-term",
    databaseId: "new_database_id",
  };
  const html = renderToStaticMarkup(
    <TaxonomySelector {...props} terms={[term]} />,
  );
  expect(html).toContain('aria-label="Add New database term"');
});
