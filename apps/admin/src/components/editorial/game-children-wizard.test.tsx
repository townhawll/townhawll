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

describe("GameChildrenSection and EditorialWizard R2.2 flows", () => {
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

  async function clickTab(label: string) {
    const tab = [...container.querySelectorAll('[role="tab"]')].find((node) =>
      node.textContent?.includes(label),
    ) as HTMLButtonElement | undefined;
    if (!tab) throw new Error(`Missing tab: ${label}`);
    await act(async () => {
      tab.click();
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

  it("uses tabs, resolves platform names, edits metadata, resolves Needs review, and blocks removing edition-referenced children", async () => {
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

    const reviewEdition = candidate("503", "Special Edition", {
      providerCategory: "Edition",
      destinations: ["GAME_EDITION"],
      requiresClassification: true,
      reviewOnly: true,
      proposed: {
        destination: "GAME_EDITION",
        name: "Special Edition",
        description: null,
        release: { precision: "YEAR", year: 2013 },
        platformIds: [],
        expansionIds: [],
      },
    });

    const data: DraftGameChildrenData = {
      candidates: [
        candidate("501", "Director's Cut"),
        candidate("502", "Already Imported Cut"),
      ],
      needsReview: [
        {
          identity: { provider: "IGDB", entity: "game", id: "503" },
          name: "Special Edition",
          providerCategory: "Edition",
          reason: "PARENT_EVIDENCE_REQUIRED",
          destinations: ["GAME_EDITION"],
          evidence: [],
          candidateId: "503",
        },
        {
          identity: { provider: "IGDB", entity: "game", id: "504" },
          name: "Whale Shark Cash Card Bundle",
          providerCategory: "Main game",
          reason: "POSSIBLE_COMMERCIAL_PRODUCT",
          destinations: ["TITLE"],
          evidence: [],
        },
        {
          identity: { provider: "IGDB", entity: "game", id: "505" },
          name: "Ambiguous Pack",
          providerCategory: "Expansion",
          reason: "EXPANSION_SCOPE",
          destinations: ["GAME_VERSION", "GAME_ADD_ON"],
          evidence: [],
          candidateId: "505",
        },
      ],
      reviewCandidates: [
        reviewEdition,
        candidate("505", "Ambiguous Pack", {
          providerCategory: "Expansion",
          destinations: ["GAME_VERSION", "GAME_ADD_ON"],
          requiresClassification: true,
          reviewOnly: true,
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
    function Harness() {
      return (
        <GameChildrenSection
          selected={selected}
          data={data}
          loading={false}
          refreshing={false}
          canOverride
          disabled={false}
          onRefresh={vi.fn()}
          onChange={(next) => {
            selected = next;
            root.render(<Harness />);
          }}
          onLocalDirtyChange={vi.fn()}
        />
      );
    }

    await act(async () => {
      root.render(<Harness />);
      await flush();
    });

    // Platform names and system requirements summary in candidate details
    expect(container.textContent).toContain("PC (Microsoft Windows)");
    await clickButton("Review details");
    expect(container.textContent).toContain("Windows (Minimum)");
    // Opening details does not auto-select
    expect(selected).toHaveLength(0);

    // Already imported candidate cannot be selected
    expect(
      (
        container.querySelector(
          'input[aria-label="Select Already Imported Cut"]',
        ) as HTMLInputElement
      ).disabled,
    ).toBe(true);

    // Select candidate 501 and edit metadata
    act(() => {
      (
        container.querySelector(
          'input[aria-label="Select Director\'s Cut"]',
        ) as HTMLInputElement
      ).click();
    });
    expect(selected).toHaveLength(1);
    const nameInput = container.querySelector(
      'input[value="Director\'s Cut"]',
    ) as HTMLInputElement;
    act(() => {
      setInputValue(nameInput, "Director's Cut Remaster");
    });
    expect(selected[0]?.content.name).toBe("Director's Cut Remaster");

    // Switch to Needs review tab: commercial bundle has no Import as independent game link, and Ignore works
    await clickButton("Needs review");
    expect(container.textContent).toContain("Whale Shark Cash Card Bundle");
    expect(container.textContent).toContain(
      "Suspected commercial bundle or currency pack",
    );
    expect(container.innerHTML).not.toContain(
      "/content/new?type=GAME&amp;id=504",
    );

    // Ambiguous Pack does not default to Version; Resolve & include stays disabled until chosen
    const resolveButtons = [...container.querySelectorAll("button")].filter(
      (node) => node.textContent?.includes("Resolve & include"),
    );
    expect((resolveButtons[1] as HTMLButtonElement).disabled).toBe(true);

    // Ignore the commercial bundle
    const ignoreButtons = [...container.querySelectorAll("button")].filter(
      (node) => node.textContent?.trim() === "Ignore",
    );
    await act(async () => {
      ignoreButtons[1]!.click();
      await flush();
    });
    expect(container.textContent).not.toContain("Whale Shark Cash Card Bundle");
    expect(container.textContent).toContain(
      "1 suggestion ignored in this session",
    );

    expect(
      container.querySelector(
        'input[aria-label="Editorial reason for Special Edition"]',
      ),
    ).toBeNull();
    await clickButton("Resolve & include");
    expect(selected).toHaveLength(2);
    expect(selected[1]?.candidateId).toBe("503");
    expect(selected[1]?.classificationReason).toBe(
      "Editorial classified as Edition",
    );

    // Unchecking a resolved edition keeps it visible in the Editions tab and allows re-checking
    const editionCheckbox = container.querySelector(
      'input[aria-label="Select Special Edition"]',
    ) as HTMLInputElement;
    expect(editionCheckbox.checked).toBe(true);
    act(() => {
      editionCheckbox.click();
    });
    await flush();
    expect(selected).toHaveLength(1);
    expect(
      container.querySelector('input[aria-label="Select Special Edition"]'),
    ).not.toBeNull();
    act(() => {
      (
        container.querySelector(
          'input[aria-label="Select Special Edition"]',
        ) as HTMLInputElement
      ).click();
    });
    await flush();
    expect(selected).toHaveLength(2);
    expect(selected[1]?.candidateId).toBe("503");
    expect(selected[1]?.content.destination).toBe("GAME_EDITION");
    expect(selected[1]?.classificationReason).toBe(
      "Editorial classified as Edition",
    );
    act(() => {
      const specialRow = container
        .querySelector('input[aria-label="Select Special Edition"]')
        ?.closest("li");
      const editBtn = Array.from(
        specialRow?.querySelectorAll("button") ?? [],
      ).find((button) => button.textContent?.trim() === "Edit");
      editBtn?.click();
    });
    await flush();

    // Now on Editions tab, link Director's Cut Remaster to Special Edition
    const versionSearch = container.querySelector(
      'input[placeholder="Search associated version"]',
    ) as HTMLInputElement;
    act(() => {
      setInputValue(versionSearch, "Director");
    });
    await clickButton("Director's Cut Remaster");
    expect(selected[1]?.versionLocalId).toBe(selected[0]?.localId);

    // Switch back to Versions tab and attempt to deselect referenced version -> blocked
    await clickTab("Versions");
    act(() => {
      (
        container.querySelector(
          'input[aria-label="Select Director\'s Cut Remaster"]',
        ) as HTMLInputElement
      ).click();
    });
    expect(selected).toHaveLength(2);
    expect(container.textContent).toContain(
      "Remove it from each edition before deselecting it.",
    );

    // Unlink version from edition, then deselect succeeds
    await clickButton("Remove Director's Cut Remaster");
    await clickTab("Versions");
    act(() => {
      (
        container.querySelector(
          'input[aria-label="Select Director\'s Cut Remaster"]',
        ) as HTMLInputElement
      ).click();
    });
    expect(selected).toHaveLength(1);
  });

  it("does not auto-refresh on reopened drafts and preserves unsaved selections on explicit refresh", async () => {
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
                  reviewCandidates: [],
                  needsReview: [],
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
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                data: {
                  id: "11111111-1111-4111-8111-111111111111",
                  revision: (body.revision ?? 1) + 1,
                  status: "WORKING",
                  candidates: [initialCandidate, refreshedCandidate],
                  reviewCandidates: [],
                  needsReview: [],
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
    draft.document.relatedGameCandidates = [initialCandidate];
    draft.document.edits = {
      ...draft.document.edits,
      gameChildren: [savedChild],
    };

    await act(async () => {
      root.render(<EditorialWizard initial={draft} />);
      await flush();
    });

    // Reopening a draft does NOT trigger refreshDraftGameChildren
    expect(
      requests.filter((r) => r.action === "refreshDraftGameChildren"),
    ).toHaveLength(0);
    expect(
      (
        container.querySelector(
          'input[aria-label="Select Saved Custom Name"]',
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);

    // Switch to DLC tab, add a manual DLC, give it a valid name
    await clickTab("DLC");
    await clickButton("Add DLC manually");
    const dlcPanel = container.querySelector('[role="tabpanel"]')!;
    const dlcNameInput = [...dlcPanel.querySelectorAll("label")]
      .find((label) => label.textContent?.includes("Name"))
      ?.querySelector("input") as HTMLInputElement;
    act(() => {
      setInputValue(dlcNameInput, "Soundtrack DLC");
    });

    // Explicit refresh preserves unsaved manual DLC and bumps revision
    await clickButton("Refresh provider results");
    expect(container.textContent).toContain("Soundtrack DLC");

    await clickTab("Versions");
    expect(container.textContent).toContain("Anniversary Edition");

    await clickButton("Save draft");
    const saveCall = requests.find((req) => req.action === "save");
    expect(saveCall?.revision).toBe(2);
    expect(
      (saveCall?.edits as { gameChildren?: DraftGameChild[] })?.gameChildren,
    ).toHaveLength(2);
  });
});
