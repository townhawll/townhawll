import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DiscoveryResult } from "@townhawll/content/discovery-contracts";
import type { DuplicateCheckResult } from "@townhawll/content";
import { ContentImport } from "./content-import";
import { QuickPreviewPanel } from "./quick-preview";
import {
  canGenerateCandidate,
  certificationLabels,
  catalogueStatus,
  releaseLabel,
} from "./presentation";
import { PreviewImage } from "./preview-image";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const selected: DiscoveryResult = {
  source: "signed-source",
  summary: {
    title: "Example title",
    originalTitle: null,
    type: "MOVIE",
    description: "<script>unsafe</script>",
    identity: { provider: "TMDB", entity: "movie", id: "123" },
    thumbnailUrl: null,
    gameCategory: null,
    releaseDate: { state: "missing", reason: "NOT_PROVIDED" },
    provenance: {
      identity: { provider: "TMDB", entity: "movie", id: "123" },
      fetchedAt: "2026-10-23T00:00:00.000Z",
      sourceUpdatedAt: null,
      sourceUrl: null,
    },
  },
};
const clear: DuplicateCheckResult = {
  exact: [],
  possible: [],
  truncated: false,
};
const base = {
  selected,
  generating: false,
  generated: false,
  generationError: null,
  onRetry: vi.fn(),
  onGenerate: vi.fn(),
};
function result(
  publicationStatus: "DRAFT" | "PUBLISHED" | "HIDDEN" | "ARCHIVED",
  deleted = false,
): DuplicateCheckResult {
  return {
    ...clear,
    exact: [
      {
        titleId: "canonical-id",
        title: "Stored title",
        type: "MOVIE",
        publicationStatus,
        deleted,
        evidence: [{ kind: "PROVIDER_MAPPING", value: "TMDB:movie:123" }],
      },
    ],
  };
}

it("links a provider match for a game edition to the child editor", () => {
  const duplicates = result("PUBLISHED");
  duplicates.exact[0]!.children = [
    {
      id: "edition-id",
      name: "Deluxe Edition",
      destination: "GAME_EDITION",
      deleted: false,
      publicationStatus: "DRAFT",
    },
  ];
  const html = panel(duplicates);
  expect(html).toContain("Deluxe Edition");
  expect(html).toContain("destination=GAME_EDITION&amp;child=edition-id");
  expect(catalogueStatus(duplicates)).toBe("Existing Game Content");
});

it("marks commercial bundles as unsupported in preview", () => {
  const bundle = {
    ...selected,
    summary: {
      ...selected.summary,
      type: "GAME" as const,
      gameCategory: "BUNDLE",
    },
  };
  const html = renderToStaticMarkup(
    <QuickPreviewPanel
      {...base}
      selected={bundle}
      state={{
        status: "ready",
        data: {
          summary: bundle.summary,
          duplicates: clear,
          checkedAt: "2026-10-23T00:00:00Z",
        },
      }}
    />,
  );
  expect(html).toContain("Commercial bundles cannot be imported");
  expect(html).not.toContain("Generate Draft");
});
function panel(duplicates: DuplicateCheckResult) {
  return renderToStaticMarkup(
    <QuickPreviewPanel
      {...base}
      state={{
        status: "ready",
        data: {
          summary: selected.summary,
          duplicates,
          checkedAt: "2026-10-23T00:00:00.000Z",
        },
      }}
    />,
  );
}
describe("content import presentation", () => {
  it("summarizes distinct regional certifications without calling missing classifications unrated", () => {
    expect(
      certificationLabels([
        { country: "US", system: "MPA", certification: "R" },
        { country: "US", system: "MPA", certification: "R" },
        { country: "IN", system: null, certification: "" },
        { country: "GB", system: "BBFC", certification: "15" },
      ]),
    ).toEqual(["US: R (MPA)", "GB: 15 (BBFC)"]);
  });
  it("renders the initial lightweight search page and advanced ID lookup", () => {
    const html = renderToStaticMarkup(<ContentImport />);
    expect(html).toContain("Import Content");
    for (const label of ["Games", "Movies", "Series", "Search", "provider ID"])
      expect(html).toContain(label);
    expect(html).not.toContain("Generate Draft");
  });
  it("uses a missing-artwork fallback and escapes provider text", () => {
    expect(
      renderToStaticMarkup(<PreviewImage src={null} title="Example poster" />),
    ).not.toContain("<img");
    expect(panel(clear)).toContain("&lt;script&gt;");
    expect(panel(clear)).not.toContain("<script>");
  });
  it("offers generation only after a successful new-title check", () => {
    expect(panel(clear)).toContain("Not Imported");
    expect(panel(clear)).toContain("Generate Draft");
    const loading = renderToStaticMarkup(
      <QuickPreviewPanel {...base} state={{ status: "loading" }} />,
    );
    expect(loading).toContain("Checking catalogue");
    expect(loading).not.toContain("Generate Draft");
    const failed = renderToStaticMarkup(
      <QuickPreviewPanel
        {...base}
        state={{ status: "error", error: "Retry safely." }}
      />,
    );
    expect(failed).toContain("Check Failed");
    expect(failed).toContain("Retry Check");
    expect(failed).not.toContain("Generate Draft");
  });
  it.each(["DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"] as const)(
    "shows existing %s status and canonical ID without dead edit links",
    (status) => {
      expect(catalogueStatus(result(status))).toBe(
        status[0] + status.slice(1).toLowerCase(),
      );
      expect(panel(result(status))).toContain("canonical-id");
      expect(panel(result(status))).not.toContain("Generate Draft");
      expect(canGenerateCandidate(result(status))).toBe(false);
    },
  );
  it("blocks deleted, possible and truncated matches", () => {
    expect(catalogueStatus(result("HIDDEN", true))).toBe("Deleted");
    const deleted = renderToStaticMarkup(
      <QuickPreviewPanel
        {...base}
        state={{
          status: "ready",
          data: {
            summary: selected.summary,
            duplicates: result("HIDDEN", true),
            workingDraft: { id: "stale-draft" },
            checkedAt: "2026-10-23T00:00:00.000Z",
          },
        }}
      />,
    );
    expect(deleted).toContain("View Deleted Title");
    expect(deleted).toContain(
      "/content/catalogue?visibility=deleted&amp;q=Stored+title",
    );
    expect(deleted).not.toContain("Resume Editorial Draft");
    expect(deleted).not.toContain("Generate Draft");
    const possible = { ...clear, possible: result("DRAFT").exact };
    expect(catalogueStatus(possible)).toBe("Possible Match");
    expect(panel(possible)).toContain("Review Matches");
    expect(panel(possible)).not.toContain("Generate Draft");
    expect(canGenerateCandidate({ ...clear, truncated: true })).toBe(false);
  });
  it("preserves known release precision rather than inventing dates", () => {
    expect(releaseLabel(selected.summary.releaseDate)).toBe("Release unknown");
    const known = {
      state: "known" as const,
      certainty: "PROVIDED" as const,
      evidence: [],
      provenance: selected.summary.provenance,
    };
    expect(
      releaseLabel({ ...known, value: { precision: "YEAR", year: 2024 } }),
    ).toBe("2024");
    expect(
      releaseLabel({
        ...known,
        value: { precision: "QUARTER", year: 2024, quarter: 2 },
      }),
    ).toBe("Q2 2024");
  });
});
