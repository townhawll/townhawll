// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  initialEditorialDocument,
  materializeEditorial,
  editorialField,
  editPersonBiography,
} from "@townhawll/content/editorial";
import { editorialDocumentSchema } from "@townhawll/content/editorial-contracts";
import { contributorHandoff } from "../../../../../packages/content/src/editorial/contributors.fixtures.ts";
import { prepareBiography } from "../../../../../packages/content/src/editorial/biographies.ts";
import { FeaturedContributorsEditor } from "./featured-contributors-editor";
import { ContributorBiographyEditor } from "./contributor-biography-editor";
import { EditorialWizard } from "./editorial-wizard";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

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
  it("keeps typing available during acceptance and preserves changes made before the response", async () => {
    const doc = fixture();
    const person = doc.source.people[0]!;
    doc.edits.featuredCast = [person.identity];
    const acceptedText = doc.biographies?.find(
      ({ identity }) => identity.id === person.identity.id,
    )?.text;
    if (!acceptedText) throw new Error("Expected a prepared biography.");
    let resolveResponse!: (value: Response) => void;
    const response = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const acceptRequest = vi.fn(() => response);
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, options?: RequestInit) =>
        url === "/api/content/drafts" && options?.method === "POST"
          ? acceptRequest()
          : Promise.resolve(Response.json({ ok: true, data: [] })),
      ),
    );
    await update(() =>
      root.render(
        <EditorialWizard
          initial={{
            id: "11111111-1111-4111-8111-111111111111",
            revision: 1,
            creatorId: "staff",
            status: "WORKING",
            currentStep: 5,
            createdAt: "2026-12-16T00:00:00Z",
            updatedAt: "2026-12-16T00:00:00Z",
            document: doc,
          }}
        />,
      ),
    );
    const editor = container.querySelector(
      `[aria-label="Biography for ${person.name}"]`,
    )!;
    const accept = editor.querySelector<HTMLButtonElement>("button")!;
    const input = editor.querySelector("textarea")!;
    await update(() => accept.click());
    expect(accept.disabled).toBe(true);
    expect(input.matches(":disabled")).toBe(false);
    await update(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, "This correction was typed during the request.");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await update(() =>
      container
        .querySelector<HTMLButtonElement>('nav button[aria-label^="1."]')!
        .click(),
    );
    const originalTitle = [...container.querySelectorAll("label")].find(
      (label) => label.textContent?.trim() === "Original title",
    )?.control;
    if (!(originalTitle instanceof HTMLInputElement))
      throw new Error("Expected an original title field.");
    expect(originalTitle.matches(":disabled")).toBe(false);
    await update(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(originalTitle, "Unrelated edit during biography review");
      originalTitle.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await update(() =>
      resolveResponse(
        Response.json({
          ok: true,
          data: {
            revision: 2,
            status: "WORKING",
            currentStep: 5,
            edits: editPersonBiography(doc.edits, person, acceptedText),
          },
        }),
      ),
    );
    expect(acceptRequest).toHaveBeenCalledTimes(1);
    expect(originalTitle.value).toBe("Unrelated edit during biography review");
    await update(() =>
      container
        .querySelector<HTMLButtonElement>('nav button[aria-label^="5."]')!
        .click(),
    );
    expect(
      container.querySelector(
        `[aria-label="Biography for ${person.name}"] textarea`,
      ),
    ).toHaveProperty("value", "This correction was typed during the request.");
  });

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
