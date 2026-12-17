// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameImportEditor } from "./game-import-editor";
import { GameChildManager } from "./game-child-manager";
import { gameChildForm, parseGameChildForm } from "./game-child-fields";
import type { GameChildReference } from "@townhawll/content/game-child-contracts";
import type { gameChildView } from "@townhawll/content/game-child-admin";

const { replace, push } = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push, refresh: vi.fn() }),
}));
vi.mock("@townhawll/ui", async (load) => {
  const actual = await load<typeof import("@townhawll/ui")>();
  return {
    ...actual,
    Select: ({
      value,
      options,
      onValueChange,
      disabled,
      "aria-label": label,
    }: ComponentProps<typeof actual.Select>) => (
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onValueChange?.(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
  };
});

type Plan = ComponentProps<typeof GameImportEditor>["plan"];
type Child = NonNullable<ReturnType<typeof gameChildView>>;
const parent = "parent-id";
const id = "draft-id";
const base = (): Plan => ({
  id,
  revision: 0,
  status: "WORKING",
  destination: "TITLE",
  parentTitleId: null,
  canonicalReady: false,
  importedTitleId: null,
  canonicalClassification: null,
  edits: null,
  result: null,
  steam: null,
  identities: [],
  platformNames: {},
  suggestion: {
    type: "EDITION",
    providerLabel: "edition",
    supported: true,
    choices: ["GAME_EDITION"],
    state: "CLASSIFIED",
    preferredDestination: "GAME_EDITION",
    reason: null,
  },
  parent: {
    status: "RESOLVED",
    candidates: [{ id: parent, name: "Base game" }],
    evidence: [],
  },
  defaults: {
    name: "Provider release",
    description: null,
    release: null,
    platforms: [],
    requirements: [],
  },
});
const child: Child = {
  id: "edition-id",
  name: "Deluxe",
  destination: "GAME_EDITION",
  revision: "2026-12-14T10:00:00.000Z",
  publicationStatus: "DRAFT",
  reviewStatus: "NEEDS_REVIEW",
  deleted: false,
  edits: {
    destination: "GAME_EDITION",
    name: "Deluxe",
    platformIds: [],
    expansionIds: [],
    addOnIds: [],
  },
  mappings: [{ provider: "IGDB", providerId: "game:4321" }],
};
type Command = {
  action: string;
  revision?: number;
  input?: { kind?: string; query?: string };
};
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  replace.mockClear();
  push.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function mockRequests(
  handle: (command: Command) => Response | Promise<Response>,
) {
  const commands: Command[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (_url, init) => {
      if (typeof init?.body !== "string")
        throw new Error("Expected a JSON request.");
      const command = JSON.parse(init.body) as Command;
      commands.push(command);
      return handle(command);
    }),
  );
  return commands;
}
const ok = (data: unknown) => Response.json({ ok: true, data });
function button(name: string) {
  const item = [...container.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === name,
  );
  if (!item) throw new Error(`Button missing: ${name}`);
  return item;
}
async function click(name: string) {
  await act(async () => {
    button(name).click();
    await Promise.resolve();
  });
}
async function input(label: string, value: string) {
  const field = [...container.querySelectorAll("label")].find(
    (node) => node.textContent?.trim() === label,
  )?.control;
  if (!(field instanceof HTMLInputElement))
    throw new Error(`Field missing: ${label}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
  });
}

describe("game child admin flows", () => {
  it.each([
    ["GAME_VERSION", "Version kind"],
    ["GAME_EDITION", "Included expansions"],
    ["GAME_ADD_ON", "Add-on kind"],
  ] as const)(
    "classifies, reviews and navigates to a %s",
    async (destination, field) => {
      const plan = base();
      if (plan.suggestion) {
        plan.suggestion.choices = [destination];
        plan.suggestion.preferredDestination = destination;
      }
      const commands = mockRequests((command) => {
        if (command.action === "lookup")
          return ok([{ id: parent, name: "Base game" }]);
        if (command.action === "submitGameChild")
          return ok({ destination, id: "new-child", parentTitleId: parent });
        const ready = command.action === "reviewGameChild";
        return ok({
          id,
          revision: ready ? 2 : 1,
          status: ready ? "READY" : "WORKING",
          destination,
          parentTitleId: parent,
        });
      });
      await act(async () => {
        root.render(
          <GameImportEditor plan={plan} canOverride backHref="/content/new" />,
        );
        await Promise.resolve();
      });
      expect(container.textContent).toContain("Belongs to Base game");
      expect(container.textContent).toContain(field);
      expect(container.textContent).not.toContain("Select artwork");
      await click("Review and submit");
      expect(
        commands
          .filter(({ action }) => action !== "lookup")
          .map(({ action, revision }) => [action, revision]),
      ).toEqual([
        ["classifyGame", 0],
        ["reviewGameChild", 1],
        ["submitGameChild", 2],
      ]);
      expect(replace).toHaveBeenCalledWith(
        `/content/catalogue/${parent}?section=game-content&destination=${destination}&child=new-child`,
      );
    },
  );

  it.each(["MISSING", "AMBIGUOUS"] as const)(
    "blocks unresolved %s parent selection",
    async (status) => {
      const plan = base();
      plan.parent = { ...plan.parent, status };
      const commands = mockRequests(() => ok([]));
      await act(async () => {
        root.render(
          <GameImportEditor
            plan={plan}
            canOverride={false}
            backHref="/content/new"
          />,
        );
        await Promise.resolve();
      });
      expect(button("Continue to editor").disabled).toBe(true);
      expect(container.textContent).toContain(
        status === "MISSING"
          ? "Import the correct base game first"
          : "More than one provider match exists",
      );
      expect(commands).toEqual([]);
    },
  );

  it("warns before selecting a manual parent that conflicts with provider matches", async () => {
    const plan = base();
    plan.parentTitleId = "manual-parent-id";
    mockRequests(() => ok([]));
    await act(async () => {
      root.render(
        <GameImportEditor
          plan={plan}
          canOverride
          forceClassify
          backHref="/content/new"
        />,
      );
      await Promise.resolve();
    });
    expect(container.textContent).toContain(
      "The selected manual parent differs from every provider-confirmed match.",
    );
    expect(container.textContent).toContain("Editorial reason");
    expect(button("Continue to editor").disabled).toBe(true);
  });

  it("does not show a missing-parent message after a manual selection", async () => {
    const plan = base();
    plan.parent = { ...plan.parent, status: "MISSING", candidates: [] };
    plan.parentTitleId = "manual-parent-id";
    mockRequests(() => ok([]));
    await act(async () => {
      root.render(
        <GameImportEditor
          plan={plan}
          canOverride
          forceClassify
          backHref="/content/new"
        />,
      );
      await Promise.resolve();
    });
    expect(container.textContent).not.toContain(
      "No provider-confirmed parent was found.",
    );
    expect(container.textContent).toContain(
      "This parent was selected manually",
    );
  });

  it("summarizes provider release rows and identifies matched Steam requirements", async () => {
    const plan = base();
    plan.destination = "GAME_VERSION";
    plan.parentTitleId = parent;
    plan.suggestion = {
      type: "REMASTER",
      providerLabel: "remaster",
      supported: true,
      choices: ["GAME_VERSION"],
      state: "CLASSIFIED",
      preferredDestination: "GAME_VERSION",
      reason: null,
    };
    plan.platformNames = { "windows-platform": "Windows" };
    plan.defaults.platforms = [
      {
        platformId: "windows-platform",
        release: { precision: "YEAR", year: 2025 },
        releaseStatus: "RELEASED",
      },
    ];
    plan.defaults.requirements = [
      {
        platform: "WINDOWS",
        tier: "MINIMUM",
        os: "Windows 10",
        cpu: null,
        gpu: null,
        ramMb: 8192,
        storageMb: 102400,
        directX: null,
        additionalNotes: null,
      },
    ];
    plan.steam = {
      identity: { provider: "STEAM", entity: "app", id: "12345" },
      appType: "GAME",
      sourceAppType: "GAME",
    };
    await act(async () => {
      root.render(
        <GameImportEditor
          plan={plan}
          canOverride
          forceClassify
          backHref="/content/new"
        />,
      );
      await Promise.resolve();
    });
    expect(container.textContent).toContain("Windows · 2025 · Released");
    expect(container.textContent).toContain("Windows — Minimum");
    expect(container.textContent).toContain(
      "Requirements are prefilled only from the confirmed Steam app",
    );
    expect(container.textContent).toContain(
      "Suggested from the imported record",
    );
  });

  it("drops incompatible reclassification fields and validates precision", () => {
    const edition = gameChildForm("GAME_EDITION", {
      destination: "GAME_EDITION",
      name: "Release",
      versionId: "version-id",
      addOnIds: ["add-on-id"],
      release: { precision: "YEAR", year: 2026 },
    });
    const version = gameChildForm("GAME_VERSION", {
      destination: "GAME_EDITION",
      name: "Release",
      versionId: "version-id",
      addOnIds: ["add-on-id"],
      release: { precision: "YEAR", year: 2026 },
    });
    expect(parseGameChildForm(edition).data).toMatchObject({
      addOnIds: ["add-on-id"],
    });
    const parsed = parseGameChildForm(version);
    expect(parsed.data).toMatchObject({
      destination: "GAME_VERSION",
      release: { precision: "YEAR", year: 2026 },
    });
    expect(parsed.data).not.toHaveProperty("addOnIds");
    expect(
      parseGameChildForm({
        ...version,
        values: { ...version.values, release: "2026-96" },
      }).success,
    ).toBe(false);
  });

  it("requires a reason for an override and submits only fields for the new destination", async () => {
    const plan = base();
    plan.destination = "GAME_EDITION";
    plan.parentTitleId = parent;
    plan.edits = {
      destination: "GAME_EDITION",
      name: "Bonus release",
      versionId: "version-id",
      addOnIds: ["included"],
    };
    const calls = mockRequests((command) =>
      command.action === "lookup"
        ? ok([{ id: parent, name: "Base game" }])
        : ok({
            id,
            revision: 1,
            status: "WORKING",
            destination: "GAME_ADD_ON",
            parentTitleId: parent,
          }),
    );
    await act(async () => {
      root.render(
        <GameImportEditor
          plan={plan}
          canOverride
          forceClassify
          backHref="/content/new"
        />,
      );
      await Promise.resolve();
    });
    await click("Change type");
    const option = container.querySelector<HTMLInputElement>(
      'input[name="game-import-destination"][value="GAME_ADD_ON"]',
    )!;
    await act(async () => {
      option.click();
      await Promise.resolve();
    });
    expect(button("Continue to editor").disabled).toBe(true);
    await input(
      "Editorial reason",
      "Provider description confirms a bonus add-on.",
    );
    await click("Continue to editor");
    expect(calls.find(({ action }) => action === "classifyGame")).toMatchObject(
      {
        reason: "Provider description confirms a bonus add-on.",
        classification: {
          destination: "GAME_ADD_ON",
          name: "Bonus release",
          kind: "DLC",
          parentTitleId: parent,
        },
      },
    );
    const serialized = JSON.stringify(
      calls.find(({ action }) => action === "classifyGame"),
    );
    expect(serialized).not.toContain("versionId");
    expect(serialized).not.toContain("addOnIds");
  });

  it("keeps unsaved manual edits on a revision conflict and respects lifecycle permissions", async () => {
    const reference: GameChildReference = {
      id: child.id,
      destination: child.destination,
    };
    const commands = mockRequests((command) => {
      if (command.action === "list")
        return ok({ items: [{ ...child, deletedAt: null }], hasMore: false });
      if (command.action === "get") return ok(child);
      if (command.action === "edit")
        return Response.json(
          { ok: false, error: "Revision conflict", code: "CONFLICT" },
          { status: 409 },
        );
      return ok([]);
    });
    await act(async () => {
      root.render(
        <GameChildManager
          parentTitleId={parent}
          initialChild={reference}
          canCreate
          canEdit
          canPublish={false}
          canDelete={false}
          onDirtyChange={() => undefined}
        />,
      );
      await Promise.resolve();
    });
    expect(container.textContent).toContain("game:4321");
    expect(container.textContent).not.toContain("Approve review");
    expect(container.textContent).not.toContain("Archive");
    await input("Name", "Unsaved Deluxe");
    await click("Save changes");
    expect(commands.find(({ action }) => action === "edit")).toMatchObject({
      input: { revision: child.revision, edits: { name: "Unsaved Deluxe" } },
    });
    expect(container.textContent).toContain("Revision conflict");
    expect(container.textContent).toContain("Unsaved changes");
  });

  it("searches edition members, creates a draft, approves it and publishes with the new revision", async () => {
    vi.useFakeTimers();
    const created = {
      ...child,
      name: "Selected edition",
      edits: { ...child.edits, name: "Selected edition", addOnIds: ["add-on"] },
    };
    const approved = {
      ...created,
      reviewStatus: "APPROVED",
      revision: "2026-12-14T10:00:01.000Z",
    };
    const commands = mockRequests((command) => {
      if (command.action === "list") return ok({ items: [], hasMore: false });
      if (command.action === "lookup")
        return ok([{ id: "add-on", name: "Bonus missions" }]);
      if (command.action === "create") return ok(created);
      if (
        command.action === "transition" &&
        command.input &&
        "action" in command.input
      )
        return ok(
          command.input.action === "approve"
            ? approved
            : { ...approved, publicationStatus: "PUBLISHED" },
        );
      return ok(created);
    });
    await act(async () => {
      root.render(
        <GameChildManager
          parentTitleId={parent}
          canCreate
          canEdit
          canPublish
          canDelete
          onDirtyChange={() => undefined}
        />,
      );
      await Promise.resolve();
    });
    await click("Editions");
    await click("Add edition manually");
    expect(container.textContent).toContain(
      "Entered manually by an administrator",
    );
    await input("Name", "Selected edition");
    await input("Included add-ons", "bonus");
    await act(() => vi.advanceTimersByTimeAsync(201));
    await click("Bonus missions");
    await click("Create draft");
    await click("Approve review");
    await click("Publish");
    const mutations = commands.filter(({ action }) =>
      ["create", "transition"].includes(action),
    );
    expect(mutations).toMatchObject([
      {
        action: "create",
        input: {
          destination: "GAME_EDITION",
          name: "Selected edition",
          addOnIds: ["add-on"],
        },
      },
      {
        action: "transition",
        input: { action: "approve", revision: child.revision },
      },
      {
        action: "transition",
        input: { action: "publish", revision: approved.revision },
      },
    ]);
    expect(container.textContent).toContain("Published");
  });

  it("discovers related provider candidates in the catalogue editor without allowing unsafe manual saves", async () => {
    mockRequests((command) => {
      if (command.action === "list") return ok({ items: [], hasMore: false });
      if (command.action === "discoverRelated")
        return ok({
          candidates: [
            {
              id: "9001",
              providerCategory: "Remaster",
              destinations: ["GAME_VERSION"],
              requiresClassification: false,
              evidence: ["remasters"],
              claims: [
                {
                  identity: { provider: "IGDB", entity: "game", id: "9001" },
                  relation: "CANONICAL_PRIMARY",
                },
              ],
              proposed: {
                destination: "GAME_VERSION",
                name: "Remastered Version",
                description: null,
                release: { precision: "YEAR", year: 2025 },
                kind: "REMASTER",
                platforms: [],
                requirements: [],
              },
            },
            {
              id: "9002",
              providerCategory: "Enhanced",
              destinations: ["GAME_VERSION"],
              requiresClassification: true,
              evidence: ["ports"],
              claims: [
                {
                  identity: { provider: "IGDB", entity: "game", id: "9002" },
                  relation: "CANONICAL_PRIMARY",
                },
              ],
              proposed: {
                destination: "GAME_VERSION",
                name: "Already Imported Version",
                description: null,
                release: null,
                kind: "ENHANCED",
                platforms: [],
                requirements: [],
              },
            },
          ],
          matches: [
            {
              key: "IGDB:game:9002",
              destination: "GAME_VERSION",
              id: "existing-version-1",
              parentTitleId: parent,
              name: "Already Imported Version",
              deleted: false,
            },
          ],
          independent: [
            {
              identity: { provider: "IGDB", entity: "game", id: "9003" },
              name: "Sequel Game",
              providerCategory: "Main game",
              description: null,
              release: null,
              evidence: ["sequels"],
            },
          ],
          needsReview: [
            {
              identity: { provider: "IGDB", entity: "game", id: "9004" },
              name: "Whale Shark Card Bundle",
              providerCategory: "Main game",
              reason: "POSSIBLE_COMMERCIAL_PRODUCT",
              destinations: ["TITLE"],
              evidence: [],
            },
            {
              identity: { provider: "IGDB", entity: "game", id: "9005" },
              name: "Special Edition",
              providerCategory: "Edition",
              reason: "PARENT_EVIDENCE_REQUIRED",
              destinations: ["GAME_EDITION"],
              evidence: [],
            },
          ],
          reviewCandidates: [],
          eligibleExpansions: [],
          truncated: false,
          reverseUnavailable: false,
          unavailableIds: [],
          steamUnavailable: [],
          steamDeferred: [],
        });
      return ok([]);
    });

    const onNavigateToRelationships = vi.fn();
    await act(async () => {
      root.render(
        <GameChildManager
          parentTitleId={parent}
          canCreate
          canEdit
          canPublish
          canDelete
          onDirtyChange={() => undefined}
          onNavigateToRelationships={onNavigateToRelationships}
        />,
      );
      await Promise.resolve();
    });

    await click("Find provider content");

    expect(container.textContent).toContain(
      "Provider suggestions (not yet in catalogue)",
    );
    expect(container.textContent).toContain("Remastered Version");
    expect(container.innerHTML).toContain("/content/new?type=GAME&amp;id=9001");
    expect(container.textContent).toContain(
      "Already in catalogue (Game version: Already Imported Version).",
    );
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(
      1,
    );
    expect(container.textContent).toContain(
      "1 related independent title found; manage independent titles in Relationships.",
    );
    await click("Open Relationships");
    expect(onNavigateToRelationships).toHaveBeenCalledTimes(1);

    await click("Needs review (2)");
    expect(container.textContent).toContain("Whale Shark Card Bundle");
    expect(container.textContent).toContain(
      "Suspected commercial bundle or currency pack",
    );
    expect(container.innerHTML).not.toContain(
      "/content/new?type=GAME&amp;id=9004",
    );
    expect(container.textContent).toContain("Special Edition");
    expect(container.innerHTML).toContain("/content/new?type=GAME&amp;id=9005");
  });

  it("requires classification decision when provider state is NEEDS_REVIEW", async () => {
    const plan = base();
    if (plan.suggestion) {
      plan.suggestion.state = "NEEDS_REVIEW";
      plan.suggestion.choices = ["GAME_ADD_ON", "TITLE"];
      plan.suggestion.preferredDestination = "GAME_ADD_ON";
    }
    mockRequests(() => ok([]));
    await act(async () => {
      root.render(
        <GameImportEditor
          plan={plan}
          canOverride
          forceClassify
          backHref="/content/new"
        />,
      );
      await Promise.resolve();
    });
    expect(container.textContent).toContain("Content classification");
    expect(button("Continue to editor").disabled).toBe(true);
  });
});
