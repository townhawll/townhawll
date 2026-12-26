// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  initialEditorialDocument,
  editorialField,
} from "@townhawll/content/editorial";
import { handoff } from "../../../../../packages/content/src/editorial/fixtures.ts";
import { OverviewEditor } from "./overview-editor";
import { GenreProposals } from "./genre-proposals";
import { bootstrapSnapshot } from "../../../../../packages/content/src/taxonomy/fixtures.ts";
import type { EditorialAiControls } from "./use-editorial-ai";
import { useEditorialAi } from "./use-editorial-ai";
import { EditorialWizard } from "./editorial-wizard";
import { reconcileGenreReviewEdits } from "./genre-review-edits";
import type {
  EditorialDraft,
  EditorialEdits,
} from "@townhawll/content/editorial-contracts";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

let root: Root, container: HTMLDivElement;
async function update(run: () => void) {
  await act(() => {
    run();
    return Promise.resolve();
  });
}
const data = () => {
  const document = initialEditorialDocument(handoff());
  document.source.title.overview = editorialField(
    "The original provider description stays available for comparison.",
    document.source.title.mappings[0]!,
  );
  return document;
};
const controls = (): EditorialAiControls => ({
  state: {
    operationId: crypto.randomUUID(),
    status: "COMPLETED",
    actionable: true,
    stale: false,
    error: null,
    proposal: {
      version: 1,
      overview: {
        status: "PROPOSED",
        text: "The AI proposal remains read-only until an explicit selection.",
        evidenceIds: ["TMDB:movie:123:overview"],
        diagnostics: [],
      },
      genres: {
        suggestions: [
          {
            id: "genres:drama",
            rationale: "Supported personal conflict.",
            evidenceIds: ["TMDB:movie:123:overview"],
          },
        ],
        diagnostics: [],
      },
    },
  },
  pending: false,
  dirty: false,
  error: null,
  onGenerate: vi.fn(() => Promise.resolve()),
  onDecide: vi.fn(() => Promise.resolve()),
});
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await update(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function click(text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (node) => node.textContent === text,
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
}
function goToClassification() {
  container
    .querySelector<HTMLButtonElement>(
      '[aria-label="3. Taxonomy & Classification"]',
    )!
    .click();
}

function setOriginalTitle(value: string) {
  const input = [...container.querySelectorAll("label")].find(
    (node) => node.textContent?.trim() === "Original title",
  )?.control;
  if (!(input instanceof HTMLInputElement))
    throw new Error("Missing original title field.");
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function mountGenreWizard({
  step = 3,
  failWith,
  failOnce = false,
  waitForDecision,
  stale = false,
  secondGenre = false,
}: {
  step?: number;
  failWith?: "revision" | "superseded" | "network" | "receipt";
  failOnce?: boolean;
  waitForDecision?: Promise<void>;
  stale?: boolean;
  secondGenre?: boolean;
} = {}) {
  const document = data();
  const proposal = controls().state!;
  if (secondGenre)
    proposal.proposal?.genres.suggestions.push({
      id: "genres:comedy",
      rationale: "Separate suggestion.",
      evidenceIds: ["TMDB:movie:123:overview"],
    });
  const initial: EditorialDraft = {
    id: crypto.randomUUID(),
    creatorId: "editor",
    revision: 4,
    currentStep: step,
    status: "WORKING",
    document,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  let state = stale
    ? { ...proposal, stale: true, actionable: false }
    : proposal;
  let saved = document.edits;
  let revision = initial.revision;
  let currentStep = initial.currentStep;
  let nextFailure = failWith;
  const mutations: {
    action: string;
    revision: number;
    edits?: EditorialEdits;
  }[] = [];
  const mockFetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (typeof init?.body !== "string") throw new Error("Missing request.");
    const request = JSON.parse(init.body) as {
      action: string;
      revision: number;
      currentStep?: number;
      decision: "ACCEPTED" | "REJECTED";
      genreId?: `genres:${string}`;
      edits?: EditorialEdits;
    };
    if (request.action === "status")
      return Response.json({ ok: true, data: { state } });
    if (request.action === "mediaStatus")
      return Response.json({ ok: true, data: null });
    mutations.push(request);
    if (request.action === "decide") {
      await waitForDecision;
      const failure = nextFailure;
      if (failOnce) nextFailure = undefined;
      if (failure === "network") throw new Error("Network interrupted.");
      if (failure === "receipt")
        return Response.json({
          ok: true,
          data: {
            state,
            draft: {
              id: initial.id,
              revision: initial.revision,
              edits: saved,
            },
          },
        });
      if (failure) {
        if (failure === "superseded")
          state = { ...state, operationId: crypto.randomUUID() };
        return Response.json({ ok: false, code: "CONFLICT" }, { status: 409 });
      }
      revision += 1;
      const genreId = request.genreId ?? "genres:drama";
      const prior = saved.aiReviews?.find(
        (review) => review.operationId === proposal.operationId,
      );
      saved = {
        ...saved,
        ...(request.decision === "ACCEPTED" && {
          canonicalTaxonomy: {
            genreIds: [...(saved.canonicalTaxonomy?.genreIds ?? []), genreId],
            keywordIds: [],
            keywordEvidence: [],
          },
        }),
        aiReviews: [
          {
            operationId: proposal.operationId,
            revision,
            overview: null,
            genres: [
              ...(prior?.genres ?? []),
              { id: genreId, decision: request.decision },
            ],
            keywords: [],
          },
        ],
      };
    } else if (request.action === "save" && request.edits) {
      revision += 1;
      saved = request.edits;
      currentStep = request.currentStep ?? currentStep;
    } else if (request.action === "review") {
      revision += 1;
      return Response.json({
        ok: true,
        data: {
          draft: {
            id: initial.id,
            revision,
            currentStep: 7,
            status: "READY",
            updatedAt: initial.updatedAt,
            edits: saved,
          },
          review: {
            ready: true,
            errors: [],
            warnings: [],
            missing: [],
            duplicates: { exact: [], possible: [], truncated: false },
            duplicateFingerprint: "checked",
          },
        },
      });
    } else if (request.action === "submit") {
      return Response.json({
        ok: true,
        data: {
          id: "title-id",
          title: "Imported title",
          slug: "imported-title",
        },
      });
    } else {
      throw new Error("Unexpected request.");
    }
    const receipt = {
      id: initial.id,
      revision,
      currentStep,
      status: "WORKING",
      updatedAt: initial.updatedAt,
      edits: saved,
    };
    return Response.json({
      ok: true,
      data:
        url === "/api/content/enrichment" ? { state, draft: receipt } : receipt,
    });
  });
  vi.stubGlobal("fetch", mockFetch);
  await update(() =>
    root.render(
      <EditorialWizard initial={initial} initialTaxonomy={bootstrapSnapshot} />,
    ),
  );
  return { mutations, savedEdits: () => saved };
}

describe("AI genre decisions in the draft wizard", () => {
  it.each([
    ["Add", "ACCEPTED", "Selected"],
    ["Reject", "REJECTED", "Rejected"],
  ] as const)(
    "saves %s immediately on a clean draft",
    async (button, decision, label) => {
      const { mutations } = await mountGenreWizard();
      await click(button);
      expect(mutations).toEqual([
        expect.objectContaining({ action: "decide", revision: 4, decision }),
      ]);
      expect(container.textContent).toContain(label);
      expect(container.textContent).not.toContain("Unsaved changes");
    },
  );

  it.each([
    ["Add", "ACCEPTED"],
    ["Reject", "REJECTED"],
  ] as const)(
    "saves %s without saving a pending metadata edit",
    async (button, decision) => {
      const { mutations, savedEdits } = await mountGenreWizard({ step: 1 });
      await update(() => setOriginalTitle("Local original title"));
      await update(goToClassification);
      await click(button);
      expect(mutations.map(({ action }) => action)).toEqual(["decide"]);
      expect(savedEdits().changes.title?.originalTitle).toBeUndefined();
      expect(container.textContent).toContain("Unsaved changes");
      await click("Save draft");
      expect(mutations[1]).toMatchObject({
        action: "save",
        revision: 5,
        edits: {
          changes: {
            title: { originalTitle: { value: "Local original title" } },
          },
          ...(decision === "ACCEPTED" && {
            canonicalTaxonomy: { genreIds: ["genres:drama"] },
          }),
          aiReviews: [{ genres: [{ id: "genres:drama", decision }] }],
        },
      });
    },
  );

  it("keeps the saved genre if local changes are discarded by leaving the page", async () => {
    const { mutations, savedEdits } = await mountGenreWizard({ step: 1 });
    await update(() => setOriginalTitle("Discard this title"));
    await update(goToClassification);
    await click("Add");
    const link = container.querySelector<HTMLAnchorElement>("a[href]")!;
    await update(() => link.click());
    expect(
      container
        .querySelector('dialog[aria-labelledby="leave-title"]')
        ?.hasAttribute("open"),
    ).toBe(true);
    await click("Leave Without Saving");
    expect(mutations.map(({ action }) => action)).toEqual(["decide"]);
    expect(savedEdits().canonicalTaxonomy?.genreIds).toEqual(["genres:drama"]);
    expect(savedEdits().changes.title?.originalTitle).toBeUndefined();
  });

  it("blocks AI review while the anime classification is unsaved", async () => {
    const { mutations } = await mountGenreWizard({ step: 1 });
    await update(() =>
      container
        .querySelector<HTMLInputElement>('input[type="radio"][value="false"]')!
        .click(),
    );
    await update(goToClassification);
    expect(container.textContent).toContain(
      "Save the anime classification change",
    );
    await click("Add");
    await click("Reject");
    expect(mutations).toEqual([]);
  });

  it("blocks AI review while manual genres are unsaved", async () => {
    const { mutations } = await mountGenreWizard();
    const manualAdd = [...container.querySelectorAll("button")].find(
      (button) =>
        button.textContent?.trim() === "Add" &&
        !button.closest("div")?.textContent?.includes("Reject"),
    )!;
    await update(() => manualAdd.click());
    expect(container.textContent).toContain("Save the manual genre changes");
    await click("Reject");
    expect(mutations).toEqual([]);
  });

  it("does not send a decision for a stale proposal", async () => {
    const { mutations } = await mountGenreWizard({ stale: true });
    expect(container.textContent).toContain("older draft or taxonomy");
    await click("Add");
    await click("Reject");
    expect(mutations).toEqual([]);
  });

  it.each(["revision", "superseded", "network"] as const)(
    "preserves local changes after a %s failure without retrying",
    async (failWith) => {
      const { mutations } = await mountGenreWizard({ step: 1, failWith });
      await update(() => setOriginalTitle("Keep my local edit"));
      await update(goToClassification);
      await click("Add");
      expect(mutations.map(({ action }) => action)).toEqual(["decide"]);
      expect(container.textContent).toContain(
        failWith === "network"
          ? "Network interrupted."
          : "Your unsaved edits are still here.",
      );
      expect(container.textContent).toContain("Unsaved changes");
      await click("Back");
      await click("Back");
      expect(
        [...container.querySelectorAll("input")].some(
          ({ value }) => value === "Keep my local edit",
        ),
      ).toBe(true);
    },
  );

  it("serializes decisions, saves and catalogue submission", async () => {
    let release: () => void = () => undefined;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { mutations } = await mountGenreWizard({
      waitForDecision: wait,
    });
    const buttons = [...container.querySelectorAll("button")];
    await update(() => {
      for (const label of ["Add", "Reject", "Save draft"])
        buttons.find((button) => button.textContent === label)!.click();
    });
    expect(mutations.map(({ action }) => action)).toEqual(["decide"]);
    expect(container.textContent).toContain("Saving genre decision…");
    const reviewStep = container.querySelector<HTMLButtonElement>(
      'button[aria-label="7. Final Review"]',
    )!;
    await update(() => reviewStep.click());
    const check = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Check draft"),
    );
    expect(check?.disabled).toBe(true);
    await update(() => check?.click());
    expect(mutations.map(({ action }) => action)).toEqual(["decide"]);
    await update(() =>
      container.querySelector<HTMLAnchorElement>("a[href]")!.click(),
    );
    expect(container.querySelector("dialog[open]")?.textContent).toContain(
      "Draft request in progress",
    );
    await click("Keep Editing");
    await update(goToClassification);
    await click("Back");
    await click("Back");
    await update(() => setOriginalTitle("Edited during AI review"));
    await update(() => reviewStep.click());
    await update(release);
    await click("Save draft");
    expect(mutations[1]).toMatchObject({
      action: "save",
      revision: 5,
      edits: {
        changes: {
          title: { originalTitle: { value: "Edited during AI review" } },
        },
      },
    });
    await click("Check draft");
    await click("Save to catalogue");
    expect(mutations.slice(-2)).toMatchObject([
      { action: "review", revision: 6 },
      { action: "submit", revision: 7 },
    ]);
  });

  it.each(["network", "receipt"] as const)(
    "retries after %s without advancing the local revision early",
    async (failWith) => {
      const { mutations } = await mountGenreWizard({
        failWith,
        failOnce: true,
      });
      await click("Add");
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        failWith === "network" ? "Network interrupted." : "outdated draft",
      );
      await click("Reject");
      expect(mutations).toMatchObject([
        { action: "decide", revision: 4, decision: "ACCEPTED" },
        { action: "decide", revision: 4, decision: "REJECTED" },
      ]);
      await click("Save draft");
      expect(mutations[2]).toMatchObject({ action: "save", revision: 5 });
    },
  );

  it("preserves manual keyword and overview edits alongside an AI receipt", () => {
    const document = data();
    const before = document.edits;
    const source = document.source.title.mappings[0]!;
    const localOverview = editorialField("Local overview", source);
    const local: EditorialEdits = {
      ...before,
      changes: { title: { overview: localOverview } },
      canonicalTaxonomy: {
        genreIds: [],
        keywordIds: ["keywords:adventure"],
        keywordEvidence: [],
      },
    };
    const receipt: EditorialEdits = {
      ...before,
      changes: { title: { overview: editorialField("AI overview", source) } },
      overviewSelection: { source: "AI", operationId: crypto.randomUUID() },
      canonicalTaxonomy: {
        genreIds: [],
        keywordIds: ["keywords:magic"],
        keywordEvidence: [],
      },
    };
    expect(reconcileGenreReviewEdits(before, local, receipt)).toMatchObject({
      changes: { title: { overview: localOverview } },
      overviewSelection: { source: "CUSTOM", operationId: null },
      canonicalTaxonomy: {
        keywordIds: ["keywords:magic", "keywords:adventure"],
      },
    });
  });

  it("accepts and rejects different suggestions using each confirmed revision", async () => {
    const { mutations, savedEdits } = await mountGenreWizard({
      secondGenre: true,
    });
    await click("Add");
    const other = [...container.querySelectorAll("p")].find(
      (row) => row.textContent === "Separate suggestion.",
    );
    await update(() =>
      other?.parentElement?.querySelectorAll("button")[1]?.click(),
    );
    expect(mutations).toMatchObject([
      { action: "decide", revision: 4, decision: "ACCEPTED" },
      { action: "decide", revision: 5, decision: "REJECTED" },
    ]);
    expect(savedEdits().aiReviews?.[0]?.genres).toEqual([
      { id: "genres:drama", decision: "ACCEPTED" },
      { id: "genres:comedy", decision: "REJECTED" },
    ]);
  });

  it("reconciles nested and artwork edits made after the request starts", () => {
    const document = data();
    const before = document.edits;
    const source = document.source.title.mappings[0]!;
    const lateEdits: EditorialEdits = {
      ...before,
      selectedMedia: [{ key: "local-artwork", purpose: "POSTER" }],
      changes: {
        title: { originalTitle: editorialField("Late edit", source) },
      },
    };
    const receipt: EditorialEdits = {
      ...before,
      canonicalTaxonomy: {
        genreIds: ["genres:drama"],
        keywordIds: [],
        keywordEvidence: [],
      },
      changes: {
        title: {
          overview: editorialField("Normalized saved overview", source),
        },
      },
    };
    expect(reconcileGenreReviewEdits(before, lateEdits, receipt)).toEqual({
      ...receipt,
      selectedMedia: lateEdits.selectedMedia,
      changes: {
        title: { ...receipt.changes.title, ...lateEdits.changes.title },
      },
    });
  });
});
describe("overview comparison interactions", () => {
  it("saves an unsaved anime choice before accepting the existing AI overview", async () => {
    const document = data(),
      state = controls().state!,
      initial: EditorialDraft = {
        id: crypto.randomUUID(),
        creatorId: "editor",
        revision: 0,
        currentStep: 1,
        status: "WORKING",
        document,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    let savedEdits = document.edits;
    const operations: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof globalThis.fetch>((url, init) => {
        if (typeof init?.body !== "string")
          throw new Error("Expected request body.");
        const body = JSON.parse(init.body) as {
          action: string;
          edits?: EditorialEdits;
        };
        if (body.action !== "status") operations.push(body);
        if (body.action === "save") savedEdits = body.edits!;
        const receipt = {
          id: initial.id,
          currentStep: 1,
          status: "WORKING",
          updatedAt: initial.updatedAt,
        };
        if (url === "/api/content/enrichment")
          return Promise.resolve(
            Response.json({
              ok: true,
              data: {
                state,
                ...(body.action === "decide"
                  ? {
                      draft: {
                        ...receipt,
                        revision: 2,
                        edits: {
                          ...savedEdits,
                          overviewSelection: {
                            source: "AI",
                            operationId: state.operationId,
                          },
                          changes: {
                            ...savedEdits.changes,
                            title: {
                              ...savedEdits.changes.title,
                              overview: editorialField(
                                state.proposal!.overview.text!,
                                document.source.title.mappings[0]!,
                              ),
                            },
                          },
                        },
                      },
                    }
                  : {}),
              },
            }),
          );
        return Promise.resolve(
          Response.json({
            ok: true,
            data: { ...receipt, revision: 1, edits: savedEdits },
          }),
        );
      }),
    );
    await update(() =>
      root.render(
        <EditorialWizard
          initial={initial}
          initialTaxonomy={bootstrapSnapshot}
        />,
      ),
    );
    await update(() =>
      container
        .querySelector<HTMLInputElement>('input[type="radio"][value="false"]')!
        .click(),
    );
    await click("Use AI overview");
    expect(operations).toMatchObject([
      {
        action: "save",
        revision: 0,
        edits: { changes: { title: { isAnime: { value: false } } } },
      },
      {
        action: "decide",
        revision: 1,
        operationId: state.operationId,
        field: "overview",
        decision: "ACCEPTED",
      },
    ]);
    expect(container.querySelector("textarea")?.value).toBe(
      state.proposal!.overview.text,
    );
  });

  it("accepts an AI genre after navigation and retains wizard progress for saving", async () => {
    const document = data(),
      state = controls().state!,
      initial: EditorialDraft = {
        id: crypto.randomUUID(),
        creatorId: "editor",
        revision: 0,
        currentStep: 1,
        status: "WORKING",
        document,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    const receipt = {
      id: initial.id,
      revision: 1,
      currentStep: 1,
      status: "WORKING",
      updatedAt: initial.updatedAt,
      edits: {
        ...document.edits,
        canonicalTaxonomy: {
          genreIds: ["genres:drama"],
          keywordIds: [],
          keywordEvidence: [],
        },
      },
    };
    const requests: unknown[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>((url, init) => {
      if (typeof init?.body !== "string")
        throw new Error("Expected request body.");
      const body = JSON.parse(init.body) as { action: string };
      requests.push(JSON.parse(init.body) as unknown);
      if (url === "/api/content/enrichment")
        return Promise.resolve(
          Response.json({
            ok: true,
            data: {
              state,
              ...(body.action === "decide" ? { draft: receipt } : {}),
            },
          }),
        );
      return Promise.resolve(Response.json({ ok: true, data: receipt }));
    });
    vi.stubGlobal("fetch", fetch);
    await update(() =>
      root.render(
        <EditorialWizard
          initial={initial}
          initialTaxonomy={bootstrapSnapshot}
        />,
      ),
    );
    await update(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="3. Taxonomy & Classification"]',
        )!
        .click(),
    );
    const add = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Add",
    )!;
    expect(add.disabled).toBe(false);
    await click("Add");
    expect(requests).toContainEqual(
      expect.objectContaining({
        action: "decide",
        field: "genre",
        genreId: "genres:drama",
        revision: 0,
      }),
    );
    expect(
      container
        .querySelector('[aria-current="step"]')
        ?.getAttribute("aria-label"),
    ).toBe("3. Taxonomy & Classification");
    await click("Save draft");
    expect(requests).toContainEqual(
      expect.objectContaining({
        action: "save",
        currentStep: 3,
        revision: 1,
        edits: { ...receipt.edits, visitedSteps: [1, 3] },
      }),
    );
  });
  it("polls only status every two seconds and stops after completion", async () => {
    vi.useFakeTimers();
    const completed = controls().state!,
      pending = { ...completed, status: "PENDING", proposal: null };
    let done = false;
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        Response.json({
          ok: true,
          data: { state: done ? completed : pending },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetch);
    const saved = vi.fn();
    function Probe() {
      useEditorialAi("00000000-0000-4000-8000-000000000000", 0, saved);
      return null;
    }
    await update(() => root.render(<Probe />));
    const initial = fetch.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(1999));
    expect(fetch).toHaveBeenCalledTimes(initial);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(fetch).toHaveBeenCalledTimes(initial + 1);
    done = true;
    await act(() => vi.advanceTimersByTimeAsync(2000));
    const finished = fetch.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(fetch).toHaveBeenCalledTimes(finished);
    for (const [, init] of fetch.mock.calls) {
      if (typeof init?.body !== "string")
        throw new Error("Expected a JSON request body.");
      expect(JSON.parse(init.body) as unknown).toEqual({
        action: "status",
        task: "OVERVIEW_GENRES",
        draftId: "00000000-0000-4000-8000-000000000000",
      });
    }
    expect(saved).not.toHaveBeenCalled();
  });
  it("ignores a stale status response when a different draft is opened", async () => {
    let resolveOld!: (response: Response) => void;
    const newer = controls().state!,
      older = controls().state!;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValue(Response.json({ ok: true, data: { state: newer } }));
    vi.stubGlobal("fetch", fetch);
    const saved = vi.fn();
    function Probe({ id }: { id: string }) {
      const ai = useEditorialAi(id, 0, saved);
      return <span>{ai.state?.operationId}</span>;
    }
    await update(() => root.render(<Probe id={crypto.randomUUID()} />));
    await update(() => root.render(<Probe id={crypto.randomUUID()} />));
    expect(container.textContent).toBe(newer.operationId);
    await act(async () => {
      resolveOld(Response.json({ ok: true, data: { state: older } }));
      await Promise.resolve();
    });
    expect(container.textContent).toBe(newer.operationId);
    expect(saved).not.toHaveBeenCalled();
  });
  it("shows the overview placeholder while generating, then distinguishes a failed proposal", async () => {
    const document = data();
    const ai = controls();
    const render = (status: "RUNNING" | "FAILED") =>
      root.render(
        <OverviewEditor
          document={document}
          edits={document.edits}
          onChange={vi.fn()}
          enrichment={{
            ...ai,
            state: { ...ai.state!, status, proposal: null },
          }}
        />,
      );
    await update(() => render("RUNNING"));
    const status = container.querySelector('[role="status"]');
    expect(status?.textContent).toContain("Generation continues");
    expect(status?.previousElementSibling?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(container.textContent).toContain(
      "The original provider description",
    );

    await update(() => render("FAILED"));
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.textContent).toContain("Generation failed");
  });

  it("keeps both sources read-only, reveals the final field after selection and preserves edits on regeneration", async () => {
    const doc = data(),
      ai = controls();
    function Editor() {
      const [edits, setEdits] = useState(doc.edits);
      return (
        <OverviewEditor
          document={doc}
          edits={edits}
          onChange={setEdits}
          enrichment={ai}
        />
      );
    }
    await update(() => root.render(<Editor />));
    expect(container.textContent).toContain("TMDB Overview");
    expect(container.textContent).toContain("AI-Generated Overview");
    expect(container.querySelector("textarea")).toBeNull();
    await click("Use provider overview");
    const textarea = container.querySelector("textarea")!;
    expect(textarea.value).toContain("original provider description");
    await update(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(textarea, "The editor's custom final wording.");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Regenerate overview & genres");
    expect(ai.onGenerate).toHaveBeenCalledTimes(1);
    expect(container.querySelector("textarea")!.value).toBe(
      "The editor's custom final wording.",
    );
    await click("Write custom overview");
    expect(container.querySelector("dialog")!.open).toBe(true);
    await click("Keep current text");
    expect(container.querySelector("textarea")!.value).toBe(
      "The editor's custom final wording.",
    );
    await click("Write custom overview");
    await click("Replace overview");
    expect(container.querySelector("textarea")!.value).toBe("");
  });
  it("uses a server-side persisted proposal decision rather than copying AI text locally", async () => {
    const doc = data(),
      ai = controls(),
      changed = vi.fn();
    await update(() =>
      root.render(
        <OverviewEditor
          document={doc}
          edits={doc.edits}
          onChange={changed}
          enrichment={ai}
        />,
      ),
    );
    await click("Use AI overview");
    expect(ai.onDecide).toHaveBeenCalledWith(
      "overview",
      "ACCEPTED",
      undefined,
      false,
    );
    expect(changed).not.toHaveBeenCalled();
  });
  it("does not show a regenerated proposal as selected or replace an older edited AI overview", async () => {
    const doc = data(),
      ai = controls();
    doc.edits.overviewSelection = {
      source: "AI",
      operationId: crypto.randomUUID(),
    };
    doc.edits.changes.title = {
      overview: editorialField(
        "Previously accepted and manually edited final overview.",
        doc.source.title.mappings[0]!,
      ),
    };
    await update(() =>
      root.render(
        <OverviewEditor
          document={doc}
          edits={doc.edits}
          onChange={vi.fn()}
          enrichment={ai}
        />,
      ),
    );
    expect(
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Use AI overview")!
        .getAttribute("aria-pressed"),
    ).toBe("false");
    expect(container.querySelector("textarea")!.value).toBe(
      "Previously accepted and manually edited final overview.",
    );
  });
  it("retains manual editing when AI fails and disables stale acceptance", async () => {
    const doc = data(),
      ai = controls();
    ai.state = {
      ...ai.state!,
      status: "FAILED",
      actionable: false,
      proposal: null,
    };
    await update(() =>
      root.render(
        <OverviewEditor
          document={doc}
          edits={doc.edits}
          onChange={vi.fn()}
          enrichment={ai}
        />,
      ),
    );
    expect(container.textContent).toContain("Generation failed");
    expect(
      [...container.querySelectorAll("button")].find(
        (button) => button.textContent === "Use provider overview",
      )!.disabled,
    ).toBe(false);
    ai.state = { ...controls().state!, stale: true, actionable: false };
    ai.dirty = true;
    await update(() =>
      root.render(
        <OverviewEditor
          document={doc}
          edits={doc.edits}
          onChange={vi.fn()}
          enrichment={ai}
        />,
      ),
    );
    expect(
      [...container.querySelectorAll("button")].find(
        (button) => button.textContent === "Use AI overview",
      )!.disabled,
    ).toBe(true);
  });
  it("retries a failed status read without requesting another generation", async () => {
    const doc = data(),
      ai = controls(),
      retry = vi.fn();
    ai.error = "Status could not be loaded.";
    ai.onRetry = retry;
    ai.state = {
      ...ai.state!,
      status: "PENDING",
      actionable: false,
      proposal: null,
    };
    await update(() =>
      root.render(
        <OverviewEditor
          document={doc}
          edits={doc.edits}
          onChange={vi.fn()}
          enrichment={ai}
        />,
      ),
    );
    await click("Retry status");
    expect(retry).toHaveBeenCalledTimes(1);
    expect(ai.onGenerate).not.toHaveBeenCalled();
    expect(ai.onDecide).not.toHaveBeenCalled();
  });
  it("displays actual genre rationale and evidence with individual accept/reject actions", async () => {
    const doc = data(),
      ai = controls();
    await update(() =>
      root.render(
        <GenreProposals
          enrichment={ai}
          taxonomy={bootstrapSnapshot}
          edits={doc.edits}
        />,
      ),
    );
    expect(container.textContent).toContain("Drama");
    expect(container.textContent).toContain("Supported personal conflict");
    await click("Add");
    expect(ai.onDecide).toHaveBeenCalledWith(
      "genre",
      "ACCEPTED",
      "genres:drama",
    );
    await click("Reject");
    expect(ai.onDecide).toHaveBeenCalledWith(
      "genre",
      "REJECTED",
      "genres:drama",
    );
  });
});
