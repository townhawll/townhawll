// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialEditorialDocument } from "@townhawll/content/editorial";
import type { EditorialDraft } from "@townhawll/content/editorial-contracts";
import type {
  DraftGameChild,
  RelatedGameCandidate,
} from "@townhawll/content/game-child-contracts";
import { handoff } from "../../../../../packages/content/src/editorial/fixtures.ts";
import { EditorialWizard } from "./editorial-wizard";
import {
  GameChildrenSection,
  type DraftGameChildrenData,
} from "./game-children-section";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function gameDraft(): EditorialDraft {
  const document = initialEditorialDocument(handoff("GAME"));
  return {
    id: "11111111-1111-4111-8111-111111111111",
    creatorId: "staff",
    revision: 1,
    status: "WORKING",
    currentStep: 8,
    createdAt: "2026-12-14T10:00:00.000Z",
    updatedAt: "2026-12-14T10:00:00.000Z",
    document,
  };
}

function candidate(
  id: string,
  name: string,
  extra: Partial<RelatedGameCandidate> = {},
): RelatedGameCandidate {
  return {
    id,
    providerCategory: "Remaster",
    destinations: ["GAME_VERSION"],
    requiresClassification: false,
    evidence: ["remasters"],
    claims: [
      {
        identity: { provider: "IGDB", entity: "game", id },
        fetchedAt: "2026-12-14T10:00:00.000Z",
        sourceUpdatedAt: null,
        sourceUrl: null,
      },
    ],
    proposed: {
      destination: "GAME_VERSION",
      name,
      description: "Updated release",
      release: { precision: "YEAR", year: 2025 },
      kind: "REMASTER",
      platforms: [
        {
          platformId: "plat-win",
          release: { precision: "YEAR", year: 2025 },
          releaseStatus: "RELEASED",
        },
      ],
      requirements: [
        {
          platform: "WINDOWS",
          tier: "MINIMUM",
          os: "Windows 10",
          cpu: null,
          gpu: null,
          ramMb: 8192,
          storageMb: 51200,
          directX: null,
          additionalNotes: null,
        },
      ],
    },
    ...extra,
  };
}

describe("GameChildrenSection and EditorialWizard game children flow", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: [] }), { status: 200 }),
        ),
      ),
    );
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function button(label: string) {
    const match = [...container.querySelectorAll("button")].find(
      (node) =>
        node.textContent?.includes(label) ||
        node.getAttribute("aria-label")?.includes(label),
    );
    if (!match) throw new Error(`Missing button: ${label}`);
    return match;
  }

  async function flush() {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  async function clickButton(label: string) {
    await act(async () => {
      button(label).click();
      await flush();
    });
  }

  function setInputValue(element: HTMLInputElement, value: string) {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  it("selects candidates, resolves platform names, edits metadata, and blocks removing edition-referenced children", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        const body = JSON.parse(
          typeof init?.body === "string" ? init.body : "{}",
        ) as {
          action?: string;
        };
        if (body.action === "lookup") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                data: [{ id: "plat-win", name: "PC (Microsoft Windows)" }],
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: [] }), { status: 200 }),
        );
      }),
    );

    const data: DraftGameChildrenData = {
      candidates: [
        candidate("501", "Director's Cut"),
        candidate("502", "Already Imported Cut"),
        candidate("503", "Ambiguous Item", {
          destinations: ["GAME_VERSION", "GAME_EDITION"],
          requiresClassification: true,
        }),
      ],
      matches: [
        {
          key: "IGDB:game:502",
          destination: "GAME_VERSION",
          id: "existing-ver",
          parentTitleId: "parent-1",
          name: "Already Imported Cut",
          publicationStatus: "PUBLISHED",
          deleted: false,
        },
      ],
      eligibleExpansions: [],
    };

    let selected: DraftGameChild[] = [];
    const onChange = vi.fn((next: DraftGameChild[]) => {
      selected = next;
    });

    function Harness() {
      return (
        <GameChildrenSection
          selected={selected}
          data={data}
          loading={false}
          refreshing={false}
          canOverride={false}
          disabled={false}
          onRefresh={vi.fn()}
          onChange={(next) => {
            onChange(next);
            root.render(<Harness />);
          }}
          onLocalDirtyChange={vi.fn()}
          onNavigateToRelationships={vi.fn()}
        />
      );
    }

    await act(async () => {
      root.render(<Harness />);
      await Promise.resolve();
    });

    // Platform names and system requirements summary in candidate details
    await clickButton("Review details");
    expect(container.textContent).toContain("PC (Microsoft Windows)");
    expect(container.textContent).toContain("Windows (Minimum)");

    // Already imported & override-required candidates cannot be selected
    expect(
      (
        container.querySelector(
          'input[aria-label="Select Already Imported Cut"]',
        ) as HTMLInputElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        container.querySelector(
          'input[aria-label="Select Ambiguous Item"]',
        ) as HTMLInputElement
      ).disabled,
    ).toBe(true);

    // Select candidate 501
    act(() => {
      (
        container.querySelector(
          'input[aria-label="Select Director\'s Cut"]',
        ) as HTMLInputElement
      ).click();
    });
    expect(selected).toHaveLength(1);
    expect(selected[0]?.candidateId).toBe("501");

    // Edit metadata of selected candidate
    const nameInput = container.querySelector(
      'input[value="Director\'s Cut"]',
    ) as HTMLInputElement;
    act(() => {
      setInputValue(nameInput, "Director's Cut Remaster");
    });
    expect(selected[0]?.content.name).toBe("Director's Cut Remaster");

    // Create a manual edition and link the selected version
    await clickButton("Add edition");
    expect(selected).toHaveLength(2);
    await clickButton("Edit");
    const versionSearch = container.querySelector(
      'input[placeholder="Search associated version"]',
    ) as HTMLInputElement;
    act(() => {
      setInputValue(versionSearch, "Director");
    });
    await clickButton("Director's Cut Remaster");
    expect(selected[1]?.versionLocalId).toBe(selected[0]?.localId);

    // Attempt to deselect referenced version -> blocked with warning
    act(() => {
      (
        container.querySelector(
          'input[aria-label="Select Director\'s Cut"]',
        ) as HTMLInputElement
      ).click();
    });
    expect(selected).toHaveLength(2);
    expect(container.textContent).toContain(
      "Remove it from each edition before deselecting it.",
    );

    // Unlink version from edition, then deselect succeeds
    await clickButton("Remove Director's Cut Remaster");
    act(() => {
      (
        container.querySelector(
          'input[aria-label="Select Director\'s Cut"]',
        ) as HTMLInputElement
      ).click();
    });
    expect(selected).toHaveLength(1);
  });

  it("preserves unsaved selections on refresh, updates revision, and restores saved draft selections", async () => {
    const requests: { action: string; revision?: number; edits?: unknown }[] =
      [];
    const initialCandidate = candidate("601", "Ultimate Upgrade");
    const refreshedCandidate = candidate("602", "Anniversary Edition");

    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        const body = JSON.parse(
          typeof init?.body === "string" ? init.body : "{}",
        ) as {
          action: string;
          revision?: number;
          edits?: unknown;
        };
        requests.push(body);
        if (body.action === "draftGameChildren") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                data: {
                  id: "11111111-1111-4111-8111-111111111111",
                  revision: 1,
                  status: "WORKING",
                  candidates: [initialCandidate],
                  matches: [],
                  eligibleExpansions: [],
                  selected: [],
                },
              }),
              { status: 200 },
            ),
          );
        }
        if (body.action === "refreshDraftGameChildren") {
          const nextRevision = (body.revision ?? 1) + 1;
          const candidates =
            nextRevision === 2
              ? [initialCandidate]
              : [initialCandidate, refreshedCandidate];
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                data: {
                  id: "11111111-1111-4111-8111-111111111111",
                  revision: nextRevision,
                  status: "WORKING",
                  candidates,
                  matches: [],
                  eligibleExpansions: [],
                  selected: [],
                },
              }),
              { status: 200 },
            ),
          );
        }
        if (body.action === "save") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                data: {
                  id: "11111111-1111-4111-8111-111111111111",
                  revision: (body.revision ?? 1) + 1,
                  status: "WORKING",
                  currentStep: 8,
                  updatedAt: "2026-12-14T10:05:00.000Z",
                  edits: body.edits,
                },
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: [] }), { status: 200 }),
        );
      }),
    );

    const savedChild: DraftGameChild = {
      localId: "33333333-3333-4333-8333-333333333333",
      candidateId: "601",
      content: {
        destination: "GAME_VERSION",
        name: "Saved Custom Name",
        description: null,
        release: { precision: "YEAR", year: 2025 },
        kind: "REMASTER",
        platforms: [],
        requirements: [],
      },
      addOnLocalIds: [],
    };
    const draft = gameDraft();
    draft.document.edits = {
      ...draft.document.edits,
      gameChildren: [savedChild],
    };

    await act(async () => {
      root.render(<EditorialWizard initial={draft} />);
      await flush();
    });

    // Saved selection is restored
    expect(container.textContent).toContain("1 selected");
    expect(
      (
        container.querySelector(
          'input[aria-label="Select Ultimate Upgrade"]',
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);

    // Add a manual unsaved add-on and give it a valid name, then refresh provider results
    await clickButton("Add add-on");
    expect(container.textContent).toContain("New add-on");
    await clickButton("Edit");
    const addOnSection = container.querySelector(
      '[aria-labelledby="game-children-heading"] section[aria-label="Add-ons"]',
    )!;
    const addOnNameInput = [...addOnSection.querySelectorAll("label")]
      .find((label) => label.textContent?.includes("Name"))
      ?.querySelector("input") as HTMLInputElement;
    act(() => {
      setInputValue(addOnNameInput, "Soundtrack DLC");
    });

    await clickButton("Refresh provider results");

    // Unsaved manual add-on and restored candidate selection are both preserved
    expect(container.textContent).toContain("Anniversary Edition");
    expect(container.textContent).toContain("Soundtrack DLC");
    expect(
      (
        container.querySelector(
          'input[aria-label="Select Ultimate Upgrade"]',
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);

    // Save draft uses latest revision (3) and includes both children
    await clickButton("Save draft");
    expect(
      container.querySelector('[role="alert"]')?.textContent,
    ).toBeUndefined();
    expect(
      requests
        .map((req) => req.action)
        .filter((action) =>
          ["draftGameChildren", "refreshDraftGameChildren", "save"].includes(
            action,
          ),
        ),
    ).toEqual([
      "draftGameChildren",
      "refreshDraftGameChildren",
      "refreshDraftGameChildren",
      "save",
    ]);
    const saveCall = requests.find((req) => req.action === "save");
    expect(saveCall?.revision).toBe(3);
    expect(
      (saveCall?.edits as { gameChildren?: DraftGameChild[] })?.gameChildren,
    ).toHaveLength(2);
  });
});
