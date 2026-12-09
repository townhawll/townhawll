// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  editorialField,
  initialEditorialDocument,
  materializeEditorial,
} from "@townhawll/content/editorial";
import { handoff } from "../../../../../packages/content/src/editorial/fixtures.ts";
import type { EditorialEdits } from "@townhawll/content/editorial-contracts";
import { FranchiseDiscovery } from "./franchise-discovery";

const {
  franchiseAdaptation,
  franchiseMembers,
  searchFranchises,
  lookupFranchiseSpinOff,
} = vi.hoisted(() => ({
  franchiseAdaptation: vi.fn(),
  franchiseMembers: vi.fn(),
  searchFranchises: vi.fn(),
  lookupFranchiseSpinOff: vi.fn(),
}));
vi.mock("../../lib/franchise-actions", () => ({
  franchiseAdaptation,
  franchiseMembers,
  searchFranchises,
  lookupFranchiseSpinOff,
}));

it("shows an already-selected game franchise once, above discovery", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const draft = initialEditorialDocument(handoff("SERIES", "100088"));
  const provenance = draft.source.title.mappings[0]!;
  const group = {
    identity: { provider: "IGDB", entity: "franchise", id: "2675" } as const,
    name: "The Last of Us",
  };
  draft.source.keywords = editorialField(
    [
      {
        identity: { provider: "TMDB", entity: "keyword", id: "1" },
        name: "based on video game",
        provenance,
      },
    ],
    provenance,
  );
  draft.edits.externalFranchises = [group];
  const onChange = vi.fn<(edits: EditorialEdits) => void>();
  franchiseAdaptation.mockResolvedValue([
    { group, games: [{ name: group.name, id: "1009" }] },
  ]);
  try {
    await act(async () => {
      root.render(
        <form>
          <FranchiseDiscovery
            draftId={crypto.randomUUID()}
            document={draft}
            candidate={materializeEditorial(draft)}
            edits={draft.edits}
            onChange={onChange}
          />
        </form>,
      );
      await Promise.resolve();
    });
    const sections = Array.from(container.querySelectorAll("section"));
    expect(sections[0]?.getAttribute("aria-label")).toBe("Selected franchises");
    expect(sections[0]?.textContent).toContain(group.name);
    expect(sections[1]?.textContent).not.toContain(group.name);
    expect(container.textContent).not.toContain("None selected");
    expect(sections[0]?.querySelector('[role="combobox"]')).not.toBeNull();
    const select = container.querySelector("select")!;
    await act(async () => {
      select.value = "SHARED_UNIVERSE";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    expect(onChange.mock.lastCall?.[0].externalFranchises).toEqual([
      { ...group, type: "SHARED_UNIVERSE" },
    ]);
  } finally {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  }
});

it("keeps provider and AI candidates unselected until the editor chooses a membership", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const draft = initialEditorialDocument(handoff("MOVIE", "862"));
  draft.source.title.title = "Toy Story";
  const provenance = draft.source.title.mappings[0]!;
  const group = {
    identity: { provider: "TMDB", entity: "collection", id: "10194" } as const,
    name: "Toy Story Collection",
    provenance,
  };
  draft.source.franchises = editorialField([group], provenance);
  const onChange = vi.fn<(edits: EditorialEdits) => void>();
  const generate = vi.fn(() => Promise.resolve());
  franchiseMembers.mockResolvedValue({
    titles: [],
    mappedName: null,
    possibleGroups: [],
  });
  searchFranchises.mockResolvedValue({ provider: [], catalogue: [] });
  lookupFranchiseSpinOff.mockResolvedValue([
    {
      identity: { provider: "TMDB", entity: "movie", id: "718789" },
      title: "Lightyear",
      year: 2022,
    },
  ]);
  async function update(run: () => void) {
    await act(async () => {
      run();
      await Promise.resolve();
    });
  }
  try {
    await update(() =>
      root.render(
        <FranchiseDiscovery
          draftId={crypto.randomUUID()}
          document={draft}
          candidate={materializeEditorial(draft)}
          edits={draft.edits}
          onChange={onChange}
          franchiseAi={{
            pending: false,
            error: null,
            generate,
            state: {
              operationId: crypto.randomUUID(),
              status: "COMPLETED",
              stale: false,
              actionable: true,
              error: null,
              proposal: null,
              franchiseSuggestions: [
                {
                  name: "Toy Story",
                  scope: "PROPERTY",
                  rationale:
                    "The wider property includes related films outside the main series.",
                },
              ],
              franchiseSpinOffs: [
                {
                  title: "Lightyear",
                  year: 2022,
                  type: "MOVIE",
                  direction: "SPIN_OFF_OF_THIS",
                  rationale:
                    "Buzz Lightyear is the focus of this standalone film.",
                },
              ],
            },
          }}
        />,
      ),
    );
    expect(container.textContent).toContain("Provider-confirmed");
    expect(container.textContent).toContain(
      "AI search completed. 2 suggestions to review.",
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    const click = (label: string) =>
      update(() => {
        const button = Array.from(container.querySelectorAll("button")).find(
          (node) => node.textContent === label,
        );
        expect(button).toBeDefined();
        button!.click();
      });
    await click("Look up");
    expect(searchFranchises).toHaveBeenCalledWith(
      expect.any(String),
      "Toy Story",
    );
    await click("Look up title");
    expect(lookupFranchiseSpinOff).toHaveBeenCalledWith(expect.any(String), {
      title: "Lightyear",
      type: "MOVIE",
      year: 2022,
    });
    expect(container.textContent).toContain("TMDB:movie:718789");
    expect(onChange).not.toHaveBeenCalled();
    await click("Add");
    expect(onChange.mock.lastCall?.[0].changes.franchises).toEqual(
      editorialField([group], provenance),
    );
    await click("Find more with AI");
    expect(generate).toHaveBeenCalledOnce();
  } finally {
    await update(() => root.unmount());
  }
});

it("shows an inline message when saving blocks franchise discovery", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const draft = initialEditorialDocument(handoff("SERIES"));
  try {
    await act(async () => {
      root.render(
        <FranchiseDiscovery
          document={draft}
          candidate={materializeEditorial(draft)}
          edits={draft.edits}
          onChange={vi.fn()}
          franchiseAi={{
            pending: false,
            error: null,
            state: null,
            generate: () => Promise.resolve(false),
          }}
        />,
      );
      await Promise.resolve();
    });
    await act(async () => {
      const button = Array.from(container.querySelectorAll("button")).find(
        (node) => node.textContent === "Find more with AI",
      );
      expect(button).toBeDefined();
      button!.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Could not start franchise discovery",
    );
  } finally {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  }
});

it("requires a search before adding a manual typed franchise and hides the option for an existing match", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const draft = initialEditorialDocument(handoff("MOVIE"));
  const provenance = draft.source.title.mappings[0]!;
  draft.source.keywords = editorialField(
    [
      {
        identity: { provider: "TMDB", entity: "keyword", id: "1" },
        name: "Example Cinematic Universe",
        provenance,
      },
    ],
    provenance,
  );
  const onChange = vi.fn<(edits: EditorialEdits) => void>();
  searchFranchises
    .mockResolvedValueOnce({ catalogue: [], provider: [] })
    .mockResolvedValueOnce({
      catalogue: [
        {
          id: "franchise",
          name: "EXAMPLE CINEMATIC UNIVERSE",
          type: "SHARED_UNIVERSE",
        },
      ],
      provider: [],
    });
  const click = (label: string) =>
    act(async () => {
      const button = [...container.querySelectorAll("button")].find(
        (item) => item.textContent === label,
      );
      expect(button).toBeDefined();
      button!.click();
      await Promise.resolve();
    });
  try {
    await act(async () => {
      root.render(
        <form>
          <FranchiseDiscovery
            draftId={crypto.randomUUID()}
            document={draft}
            candidate={materializeEditorial(draft)}
            edits={draft.edits}
            onChange={onChange}
          />
        </form>,
      );
      await Promise.resolve();
    });
    expect(container.textContent).not.toContain("Add manually");
    await click("Search for franchise");
    expect(container.textContent).toContain("Add manually");
    await act(async () => {
      const select = container.querySelector("select")!;
      select.value = "SHARED_UNIVERSE";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    await click("Add manually");
    expect(onChange.mock.lastCall?.[0].manualFranchises).toEqual([
      {
        name: "Example Cinematic Universe",
        type: "SHARED_UNIVERSE",
      },
    ]);
    await click("Search for franchise");
    expect(container.textContent).toContain("EXAMPLE CINEMATIC UNIVERSE");
    expect(container.textContent).not.toContain("Add manually");
  } finally {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  }
});

it("hides dismissed leads from a new proposal and lets editors restore them", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const draft = initialEditorialDocument(handoff("MOVIE"));
  const draftId = crypto.randomUUID();
  const onChange = vi.fn<(edits: EditorialEdits) => void>();
  function render(edits: EditorialEdits, name: string) {
    act(() =>
      root.render(
        <FranchiseDiscovery
          draftId={draftId}
          document={draft}
          candidate={materializeEditorial(draft)}
          edits={edits}
          onChange={onChange}
          franchiseAi={{
            error: null,
            pending: false,
            generate: () => Promise.resolve(),
            state: {
              operationId: crypto.randomUUID(),
              status: "COMPLETED",
              stale: false,
              actionable: true,
              error: null,
              proposal: null,
              franchiseSuggestions: [
                {
                  name,
                  scope: "CONTINUITY",
                  rationale: "Possible shared story continuity.",
                },
              ],
              franchiseSpinOffs: [
                {
                  title: "Future Branch",
                  direction: "SPIN_OFF_OF_THIS",
                  type: "MOVIE",
                  year: 2022,
                  rationale: "A spin-off follows a supporting character.",
                },
              ],
            },
          }}
        />,
      ),
    );
  }
  try {
    render(draft.edits, "Galaxy Continuity");
    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Dismiss Galaxy Continuity"]',
        )!
        .click(),
    );
    const afterFranchise = onChange.mock.lastCall![0];
    render(afterFranchise, "Galaxy-Continuity");
    expect(container.textContent).not.toContain("Galaxy-Continuity");
    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Dismiss Future Branch"]',
        )!
        .click(),
    );
    const afterBoth = onChange.mock.lastCall![0];
    render(afterBoth, "Galaxy-Continuity");
    expect(container.textContent).not.toContain("Future Branch");
    expect(container.textContent).toContain(
      "All suggestions from this search are dismissed",
    );
    const restore = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Restore dismissed suggestions"),
    );
    act(() => restore!.click());
    render(onChange.mock.lastCall![0], "Galaxy-Continuity");
    expect(container.textContent).toContain("Galaxy-Continuity");
    expect(container.textContent).toContain("Future Branch");
    expect(onChange.mock.lastCall![0].catalogueFranchises).toBeUndefined();
  } finally {
    act(() => root.unmount());
  }
});
