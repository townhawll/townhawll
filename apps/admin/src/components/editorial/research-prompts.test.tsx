// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  initialEditorialDocument,
  materializeEditorial,
} from "@townhawll/content/editorial";
import { handoff } from "../../../../../packages/content/src/editorial/fixtures.ts";
import { bootstrapSnapshot } from "../../../../../packages/content/src/taxonomy/fixtures.ts";
import { ResearchPrompts } from "./research-prompts";
import { buildResearchPrompt } from "../../lib/editorial-research";

it.each([
  ["Overview Research", { category: "overview" }],
  [
    "Watch / Buy / Play Availability",
    { category: "availability", regions: "IN" },
  ],
  ["Certification & Age Ratings", { category: "ratings", regions: "IN" }],
  ["Release & Production Details", { category: "release", regions: "IN" }],
] as const)(
  "copies %s with the correct scope without displaying the prompt",
  async (label, options) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const draft = initialEditorialDocument(handoff("MOVIE"));
    const original = structuredClone(draft);
    const context = {
      document: draft,
      candidate: materializeEditorial(draft),
      taxonomy: bootstrapSnapshot,
      watchProviders: [],
    };
    const writeText = vi
      .fn<(prompt: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    vi.stubGlobal("navigator", {
      clipboard: { writeText },
      userAgent: navigator.userAgent,
      platform: navigator.platform,
    });
    const button = (label: string) =>
      [...container.querySelectorAll("button")].find(
        (node) => node.textContent?.trim() === label,
      )!;
    try {
      act(() => root.render(<ResearchPrompts context={context} />));
      expect(container.querySelector("textarea")).toBeNull();
      act(() => button("AI Research Prompts").click());
      expect(container.querySelector("dialog")?.open).toBe(true);
      expect(container.querySelector("textarea")).toBeNull();
      act(() => {
        container
          .querySelector('[role="combobox"]')!
          .dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
          );
      });
      const task = [
        ...document.querySelectorAll<HTMLElement>('[role="option"]'),
      ].find((option) => option.textContent === label);
      expect(task).toBeDefined();
      act(() => task!.click());
      if ("regions" in options)
        expect(
          [...container.querySelectorAll('[role="combobox"]')].map(
            (select) => select.textContent,
          ),
        ).toContain("India");
      await act(() => {
        button("Copy prompt").click();
        return Promise.resolve();
      });
      const prompt = buildResearchPrompt(context, options);
      expect(writeText).toHaveBeenCalledWith(prompt);
      expect(container.textContent).not.toContain(prompt);
      expect(container.querySelector("textarea")).toBeNull();
      expect(container.querySelector('[role="status"]')?.textContent).toBe(
        "Prompt copied.",
      );
      expect(draft).toEqual(original);
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  },
);

it("explains an unavailable prompt and disables copying", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draft = initialEditorialDocument(handoff("SERIES"));
  draft.edits.canonical.title = " ";
  const context = {
    document: draft,
    candidate: materializeEditorial(draft),
    taxonomy: bootstrapSnapshot,
    watchProviders: [],
  };
  try {
    act(() => root.render(<ResearchPrompts context={context} />));
    act(() => container.querySelector("button")!.click());
    expect(container.textContent).toContain("Enter a title in Basics");
    const copy = [...container.querySelectorAll("button")].find(
      (node) => node.textContent === "Copy prompt",
    );
    expect(copy?.disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
