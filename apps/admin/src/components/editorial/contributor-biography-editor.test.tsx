// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  initialEditorialDocument,
  materializeEditorial,
  editorialField,
} from "@townhawll/content/editorial";
import { editorialDocumentSchema } from "@townhawll/content/editorial-contracts";
import { contributorHandoff } from "../../../../../packages/content/src/editorial/contributors.fixtures.ts";
import { prepareBiography } from "../../../../../packages/content/src/editorial/biographies.ts";
import { FeaturedContributorsEditor } from "./featured-contributors-editor";
import { ContributorBiographyEditor } from "./contributor-biography-editor";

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function fixture() {
  const doc = initialEditorialDocument(contributorHandoff());
  doc.biographies = doc.source.people
    .filter((_, index) => index !== 2)
    .map((person, index) => ({
      ...prepareBiography({
        ...person,
        biography: editorialField(
          `${person.name} is an actor and director.`,
          person.provenance,
        ),
      }),
      id: `00000000-0000-4000-8000-00000000000${index}`,
    }));
  return doc;
}
function button(text: string) {
  return [...container.querySelectorAll("button")].find(
    (b) => b.textContent === text,
  )!;
}

describe("featured biography review", () => {
  it("blocks approval of raw provider text while a newly featured biography is being prepared", async () => {
    const doc = fixture(),
      person = doc.source.people[2]!,
      onReviewBiography = vi.fn();
    person.biography = editorialField(
      `${person.name} is a producer. They won a Filmfare Award.`,
      person.provenance,
    );
    doc.edits.featuredCrew = [person.identity];
    const render = (preparing: boolean) =>
      root.render(
        <FeaturedContributorsEditor
          document={doc}
          candidate={materializeEditorial(doc)}
          edits={doc.edits}
          onChange={vi.fn()}
          onReviewBiography={onReviewBiography}
          biographiesPreparing={preparing}
        />,
      );
    const editor = () =>
      container.querySelector(`[aria-label="Biography for ${person.name}"]`)!;
    const accept = () => editor().querySelector<HTMLButtonElement>("button")!;
    await update(() => render(true));
    expect(editor().textContent).toContain("Preparing biography…");
    expect(accept().disabled).toBe(true);
    await update(() => accept().click());
    expect(onReviewBiography).not.toHaveBeenCalled();

    doc.biographies!.push({
      ...prepareBiography(person),
      id: "00000000-0000-4000-8000-000000000099",
    });
    await update(() => render(false));
    expect(editor().textContent).not.toContain("Preparing biography…");
    expect(editor().querySelector("textarea")?.value).not.toContain("Filmfare");
    expect(accept().disabled).toBe(false);
    await update(() => accept().click());
    expect(onReviewBiography).toHaveBeenCalledWith(person.identity, "ACCEPTED");
  });

  it("offers an explicit update for older generated biographies without refreshing accepted text", async () => {
    const doc = fixture(),
      first = doc.biographies![0]!,
      prepare = vi.fn(() => Promise.resolve());
    delete first.rulesVersion;
    // Isolate the older proposal; other featured people have complete career responses.
    doc.personDetails = doc.source.people.map((person) => ({
      person: {
        ...person,
        careerCredits: editorialField([], person.provenance),
      },
      existingPersonId: null,
    }));
    const render = () =>
      root.render(
        <FeaturedContributorsEditor
          document={doc}
          candidate={materializeEditorial(doc)}
          edits={doc.edits}
          onChange={vi.fn()}
          onPrepareBiographies={prepare}
        />,
      );
    await update(render);
    await update(() => button("Update generated biographies").click());
    expect(prepare).toHaveBeenCalledOnce();
    doc.biographyReviews = [
      {
        identity: first.identity,
        proposalId: first.id,
        method: first.method,
        decision: "ACCEPTED",
        text: first.text,
      },
    ];
    await update(render);
    expect(button("Update generated biographies")).toBeUndefined();
  });
  it("keeps an explicit retry available when the current short biography lacks career data", async () => {
    const doc = fixture(),
      prepare = vi.fn(() => Promise.resolve());
    await update(() =>
      root.render(
        <FeaturedContributorsEditor
          document={doc}
          candidate={materializeEditorial(doc)}
          edits={doc.edits}
          onChange={vi.fn()}
          onPrepareBiographies={prepare}
        />,
      ),
    );
    await update(() => button("Update generated biographies").click());
    expect(prepare).toHaveBeenCalledOnce();
  });
  it("shows filled inputs for cast and crew without biography toggles or duplicate prose", async () => {
    const doc = fixture(),
      onReviewBiography = vi.fn(),
      onChange = vi.fn();
    await update(() =>
      root.render(
        <FeaturedContributorsEditor
          document={doc}
          candidate={materializeEditorial(doc)}
          edits={doc.edits}
          onChange={onChange}
          onReviewBiography={onReviewBiography}
        />,
      ),
    );
    for (const kind of ["cast", "crew"]) {
      const section = container.querySelector(
        `section[aria-label="Featured ${kind}"]`,
      )!;
      expect(section.querySelector("textarea")?.value).toContain(
        "is an actor and director",
      );
    }
    expect(
      container.querySelector('[aria-label^="Biography for"] details'),
    ).toBeNull();
    expect(container.querySelector("blockquote")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(onReviewBiography).not.toHaveBeenCalled();
    await update(() => button("Accept biography").click());
    expect(onReviewBiography).toHaveBeenCalledWith(
      doc.source.people[3]!.identity,
      "ACCEPTED",
    );
  });
  it("keeps manual input as the draft value and accepts it without replacing it with the original suggestion", async () => {
    const doc = fixture(),
      onReviewBiography = vi.fn();
    let latest = doc.edits;
    function Editor() {
      const [edits, setEdits] = useState(doc.edits);
      const current = { ...doc, edits };
      return (
        <ContributorBiographyEditor
          person={materializeEditorial(current).people[0]!}
          document={current}
          edits={edits}
          onChange={(next) => {
            latest = next;
            setEdits(next);
          }}
          onReviewBiography={onReviewBiography}
        />
      );
    }
    await update(() => root.render(<Editor />));
    const input = container.querySelector("textarea")!;
    await update(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, "My edited biography.");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector("textarea")?.value).toBe(
      "My edited biography.",
    );
    await update(() => button("Accept biography").click());
    expect(onReviewBiography).toHaveBeenCalledWith(
      doc.source.people[0]!.identity,
      "ACCEPTED",
    );
    const resumed = editorialDocumentSchema.parse(
      JSON.parse(JSON.stringify({ ...doc, edits: latest })),
    );
    await update(() =>
      root.render(
        <ContributorBiographyEditor
          person={materializeEditorial(resumed).people[0]!}
          document={resumed}
          edits={resumed.edits}
          onChange={vi.fn()}
          onReviewBiography={onReviewBiography}
        />,
      ),
    );
    expect(container.querySelector("textarea")?.value).toBe(
      "My edited biography.",
    );
    expect(container.textContent).toContain("Not accepted");
  });
  it("requires accepting again after an accepted biography changes", async () => {
    const doc = fixture(),
      p = doc.source.people[0]!;
    doc.edits.changes.people = [
      { ...p, biography: editorialField("Accepted biography.", p.provenance) },
    ];
    doc.biographyReviews = [
      {
        identity: p.identity,
        proposalId: null,
        decision: "ACCEPTED",
        method: "MANUAL",
        text: "Accepted biography.",
      },
    ];
    const render = () =>
      root.render(
        <ContributorBiographyEditor
          person={materializeEditorial(doc).people[0]!}
          document={doc}
          edits={doc.edits}
          onChange={vi.fn()}
          onReviewBiography={vi.fn()}
        />,
      );
    await update(render);
    expect(button("Accepted").disabled).toBe(true);
    doc.edits.changes.people[0]!.biography = editorialField(
      "Changed biography.",
      p.provenance,
    );
    await update(render);
    expect(button("Accept biography").disabled).toBe(false);
    expect(container.textContent).toContain("Not accepted");
  });
  it("reuses an exact catalogue match and asks for acceptance only after editing", async () => {
    const doc = fixture(),
      p = doc.source.people[0]!;
    p.biography = {
      state: "known",
      value: "Shared catalogue biography.",
      certainty: "PROVIDED",
      provenance: p.provenance,
      evidence: ["TOWNHAWLL_EXISTING_PERSON"],
    };
    doc.personDetails = [{ person: p, existingPersonId: "canonical-person" }];
    const render = () =>
      root.render(
        <ContributorBiographyEditor
          person={p}
          document={doc}
          edits={doc.edits}
          onChange={vi.fn()}
          onReviewBiography={vi.fn()}
        />,
      );
    await update(render);
    expect(container.querySelector("textarea")?.value).toBe(
      "Shared catalogue biography.",
    );
    expect(container.textContent).toContain("Reused · Catalogue biography");
    expect(container.textContent).not.toContain("Accept biography");
    doc.edits.changes.people = [
      { ...p, biography: editorialField("Edited wording.", p.provenance) },
    ];
    await update(render);
    expect(button("Accept biography").disabled).toBe(false);
    expect(container.textContent).toContain("Not accepted");
  });
  it("keeps blank biographies saveable as drafts and disables accepting an empty value", async () => {
    const doc = fixture(),
      p = doc.source.people[0]!;
    doc.biographies = [];
    await update(() =>
      root.render(
        <ContributorBiographyEditor
          person={p}
          document={doc}
          edits={doc.edits}
          onChange={vi.fn()}
          onReviewBiography={vi.fn()}
        />,
      ),
    );
    expect(container.querySelector("textarea")?.value).toBe("");
    expect(button("Accept biography").disabled).toBe(true);
    expect(container.textContent).toContain("save the draft unfinished");
  });
});
