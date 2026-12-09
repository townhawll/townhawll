// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  initialEditorialDocument,
  materializeEditorial,
} from "@townhawll/content/editorial";
import { emptyTaxonomySelection } from "@townhawll/content/taxonomy";
import { handoff } from "../../../../../packages/content/src/editorial/fixtures.ts";
import { bootstrapSnapshot } from "../../../../../packages/content/src/taxonomy/fixtures.ts";
import type { EditorialEdits } from "@townhawll/content/editorial-contracts";
import type { EditorialAiControls } from "./use-editorial-ai";
import { KeywordProposals } from "./keyword-proposals";
import { TaxonomySection } from "./taxonomy-section";

let root: Root, container: HTMLDivElement;
async function update(run: () => void) {
  await act(async () => {
    run();
    await Promise.resolve();
  });
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await update(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
function controls(): EditorialAiControls {
  return {
    pending: false,
    dirty: false,
    error: null,
    onGenerate: vi.fn(() => Promise.resolve()),
    onDecide: vi.fn(() => Promise.resolve()),
    onRetry: vi.fn(),
    state: {
      operationId: crypto.randomUUID(),
      status: "COMPLETED",
      actionable: true,
      stale: false,
      error: null,
      proposal: null,
      keywordProposal: {
        version: 1,
        mode: "SOURCE_SUPPORTED",
        identity: { provider: "TMDB", entity: "movie", id: "123" },
        diagnostics: [],
        suggestions: [
          {
            id: "keywords:espionage",
            rationale: "The description establishes an undercover spy mission.",
            basis: "INTERPRETATION",
            prominence: "DEFINING",
            evidence: [
              {
                id: "tmdb:movie:123:overview:excerpt:0",
                sourceId: "tmdb:movie:123:overview",
                kind: "DESCRIPTION",
                excerpt:
                  "An undercover spy infiltrates an organized crime syndicate.",
              },
            ],
            warnings: ["Review the meaning and prominence."],
          },
        ],
      },
    },
  };
}
async function render(
  ai: EditorialAiControls,
  edits = initialEditorialDocument(handoff()).edits,
) {
  await update(() =>
    root.render(
      <KeywordProposals
        keywordEnrichment={ai}
        edits={edits}
        taxonomy={bootstrapSnapshot}
      />,
    ),
  );
}
async function clickLabel(label: string) {
  await update(() =>
    container
      .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
      .click(),
  );
}
describe("keyword proposal review", () => {
  it("shows withheld keyword names and reasons with safe fallbacks and no acceptance controls", async () => {
    const ai = controls();
    ai.state!.keywordProposal!.diagnostics = [
      { id: "keywords:espionage", code: "INSUFFICIENT_SUPPORT" },
      { id: "keywords:unknown-term", code: "UNAVAILABLE" },
      { id: null, code: "INVALID_ITEM" },
      { id: "keywords:espionage", code: "DUPLICATE" },
      { id: "keywords:espionage", code: "INVALID_EVIDENCE" },
      { id: "keywords:espionage", code: "SPOILER" },
      { id: "keywords:espionage", code: "REDUNDANT" },
      { id: "keywords:espionage", code: "LIMIT" },
    ];
    await render(ai);
    const details = [...container.querySelectorAll("details")].find((element) =>
      element.querySelector("summary")?.textContent?.includes("withheld"),
    )!;
    expect(details.open).toBe(false);
    await update(() => details.querySelector("summary")!.click());
    expect(details.open).toBe(true);
    expect(details.querySelectorAll("li")).toHaveLength(8);
    expect(details.textContent).toContain("Spy");
    expect(details.textContent).toContain("previous wording-based policy");
    expect(details.textContent).toContain("keywords:unknown-term");
    expect(details.textContent).toContain("Unidentified keyword");
    expect(details.textContent).toContain("required response format");
    expect(details.textContent).toContain("more than once");
    expect(details.textContent).toContain("missing or repeated");
    expect(details.textContent).toContain("previous spoiler policy");
    expect(details.textContent).toContain("previous overlap policy");
    expect(details.textContent).toContain("size limit");
    expect(details.querySelector("button")).toBeNull();
    expect(ai.onDecide).not.toHaveBeenCalled();
  });
  it("hides withheld details when validation has no diagnostics", async () => {
    await render(controls());
    expect(container.textContent).not.toContain("withheld by validation");
  });
  it("shows AI-reported basis and spoiler notes without disabling editorial acceptance", async () => {
    const ai = controls();
    ai.state!.keywordProposal!.suggestions[0]!.basis = "DIRECT";
    ai.state!.keywordProposal!.suggestions[0]!.warnings = [
      "The AI flagged a potential spoiler; review before accepting.",
    ];
    await render(ai);
    expect(container.textContent).toContain("AI-reported basis: direct");
    expect(container.textContent).toContain("AI flagged a potential spoiler");
    expect(container.textContent).not.toContain("withheld by validation");
    await clickLabel("Add Spy from AI suggestions");
    expect(ai.onDecide).toHaveBeenCalledWith(
      "keyword",
      "ACCEPTED",
      "keywords:espionage",
    );
  });
  it("displays real evidence separately and accepts or rejects only explicit items", async () => {
    const ai = controls();
    await render(ai);
    expect(container.textContent).toContain(
      "AI-reported basis: interpretation",
    );
    expect(container.querySelector("blockquote")?.textContent).toContain(
      "An undercover spy",
    );
    expect(container.textContent).not.toContain("verified fact");
    await clickLabel("Add Spy from AI suggestions");
    expect(ai.onDecide).toHaveBeenCalledWith(
      "keyword",
      "ACCEPTED",
      "keywords:espionage",
    );
    await clickLabel("Reject Spy AI suggestion");
    expect(ai.onDecide).toHaveBeenCalledWith(
      "keyword",
      "REJECTED",
      "keywords:espionage",
    );
    expect(ai.onGenerate).not.toHaveBeenCalled();
  });
  it("identifies selected and rejected items without deleting independent selections", async () => {
    const ai = controls(),
      edits = initialEditorialDocument(handoff()).edits;
    edits.canonicalTaxonomy = {
      ...emptyTaxonomySelection(),
      keywordIds: ["keywords:espionage"],
    };
    edits.aiReviews = [
      {
        operationId: ai.state!.operationId,
        revision: 1,
        overview: null,
        genres: [],
        keywords: [{ id: "keywords:espionage", decision: "REJECTED" }],
      },
    ];
    await render(ai, edits);
    expect(
      container.querySelector<HTMLButtonElement>(
        '[aria-label="Add Spy from AI suggestions"]',
      )!.disabled,
    ).toBe(true);
    expect(container.textContent).toContain("Selected");
    expect(container.textContent).toContain("Rejected");
    expect(edits.canonicalTaxonomy.keywordIds).toEqual(["keywords:espionage"]);
  });
  it.each(["PENDING", "RUNNING", "FAILED", "CANCELLED"] as const)(
    "shows truthful %s state while manual work remains available",
    async (status) => {
      const ai = controls();
      ai.state = {
        ...ai.state!,
        status,
        actionable: false,
        keywordProposal: null,
      };
      await render(ai);
      expect(
        container.querySelector(
          'button[aria-label="Add Spy from AI suggestions"]',
        ),
      ).toBeNull();
      if (status === "PENDING" || status === "RUNNING")
        expect(container.textContent).toContain("You can keep editing");
      else expect(container.textContent).toContain("unchanged");
    },
  );
  it("treats empty completion as success and permits explicit regeneration", async () => {
    const ai = controls();
    ai.state!.keywordProposal!.suggestions = [];
    await render(ai);
    expect(container.textContent).toContain(
      "Completed with no keyword suggestions to review",
    );
    await update(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Regenerate keywords")!
        .click(),
    );
    expect(ai.onGenerate).toHaveBeenCalledTimes(1);
    expect(ai.onDecide).not.toHaveBeenCalled();
  });
  it("allows adding current suggestions with unsaved content changes", async () => {
    const ai = controls();
    ai.dirty = true;
    await render(ai);
    expect(container.textContent).toContain("saves your current edits first");
    await clickLabel("Add Spy from AI suggestions");
    expect(ai.onDecide).toHaveBeenCalledWith(
      "keyword",
      "ACCEPTED",
      "keywords:espionage",
    );
  });
  it("blocks stale suggestions and allows status retry without regeneration", async () => {
    const ai = controls();
    ai.dirty = true;
    ai.state = { ...ai.state!, stale: true, actionable: false };
    ai.error = "Status unavailable";
    await render(ai);
    expect(
      container.querySelector<HTMLButtonElement>(
        '[aria-label="Add Spy from AI suggestions"]',
      )!.disabled,
    ).toBe(true);
    expect(container.textContent).toContain(
      "older draft, taxonomy or validation policy",
    );
    await update(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Retry status")!
        .click(),
    );
    expect(ai.onRetry).toHaveBeenCalledTimes(1);
    expect(ai.onGenerate).not.toHaveBeenCalled();
  });
  it("reuses the existing selector for manual add/remove and keeps provider matches distinct", async () => {
    const doc = initialEditorialDocument(handoff()),
      ai = controls();
    function Editor() {
      const [edits, setEdits] = useState<EditorialEdits>(doc.edits);
      return (
        <TaxonomySection
          document={doc}
          candidate={materializeEditorial({ ...doc, edits })}
          edits={edits}
          onChange={setEdits}
          taxonomy={bootstrapSnapshot}
          keywordEnrichment={ai}
        />
      );
    }
    await update(() => root.render(<Editor />));
    await update(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Discovery keywords")!
        .click(),
    );
    expect(container.textContent).toContain("AI suggested keywords");
    expect(container.textContent).toContain("Provider keyword matches");
    expect(container.textContent).toContain(
      "TownHawll fixed discovery keywords",
    );
    await clickLabel("Add Spy");
    expect(container.querySelector('[aria-label="Remove Spy"]')).not.toBeNull();
    await clickLabel("Remove Spy");
    expect(container.querySelector('[aria-label="Remove Spy"]')).toBeNull();
    expect(ai.onDecide).not.toHaveBeenCalled();
  });
});
