// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  initialEditorialDocument,
  materializeEditorial,
  editorialField,
} from "@townhawll/content/editorial";
import { mediaCandidateKey } from "@townhawll/integrations/selection";
import type { MediaCandidate } from "@townhawll/integrations/contracts";
import { contributorHandoff } from "../../../../../packages/content/src/editorial/contributors.fixtures.ts";
import { FeaturedContributorsEditor } from "./featured-contributors-editor";
import { PeopleEditor } from "./people-editor";

let container: HTMLDivElement, root: Root;
async function update(run: () => void) {
  await act(async () => {
    run();
    await Promise.resolve();
  });
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await update(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function click(label: string) {
  await update(() =>
    container
      .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
      .click(),
  );
}
describe("featured contributor editing", () => {
  it("edits the featured person's name, birth date and birthplace in the draft", async () => {
    const document = initialEditorialDocument(contributorHandoff());
    function Editor() {
      const [edits, onChange] = useState(document.edits);
      return (
        <FeaturedContributorsEditor
          document={document}
          candidate={materializeEditorial({ ...document, edits })}
          edits={edits}
          onChange={onChange}
        />
      );
    }
    await update(() => root.render(<Editor />));
    const card = container.querySelector(
      'section[aria-label="Featured crew"] li',
    )!;
    await update(() => card.querySelector("summary")!.click());
    const change = async (label: string, value: string) => {
      const field = [...card.querySelectorAll("label")].find(
        (row) => row.textContent === label,
      )!;
      const input = card.querySelector<HTMLInputElement>(
        `[id="${field.htmlFor}"]`,
      )!;
      await update(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set?.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        if (input.type === "date")
          input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    await change("Name", "Corrected director");
    await change("Birthplace", "Mumbai, India");
    await change("Born", "1979-11-20");
    expect(card.textContent).toContain("Corrected director");
    expect(card.querySelector("dl")?.textContent).toContain("Mumbai, India");
    expect(card.querySelector("time")?.dateTime).toBe("1979-11-20");
    await change("Birthplace", "");
    expect(card.querySelector("dl")?.textContent).not.toContain(
      "Mumbai, India",
    );
  });

  it("shows cast and crew portraits, honors the selected image, and falls back for missing or broken images", async () => {
    const document = initialEditorialDocument(contributorHandoff());
    const director = document.source.people[0]!,
      actor = document.source.people[3]!;
    const portrait = (
      person: typeof director,
      name: string,
    ): MediaCandidate => ({
      owner: { kind: "PERSON", identity: person.identity },
      purpose: "PERSON_IMAGE",
      sourceType: "PROFILE",
      providerAssetId: `/${name}.jpg`,
      sourceUrl: `https://image.tmdb.org/t/p/original/${name}.jpg`,
      width: 300,
      height: 450,
      languageCode: null,
      provenance: person.provenance,
    });
    const first = portrait(director, "first"),
      selected = portrait(director, "selected");
    director.media = editorialField([first, selected], director.provenance);
    actor.media = editorialField([portrait(actor, "actor")], actor.provenance);
    director.birthday = editorialField("1970-04-12", director.provenance);
    director.placeOfBirth = editorialField("Pune, India", director.provenance);
    actor.birthday = editorialField("1985-06-23", actor.provenance);
    actor.placeOfBirth = editorialField(
      "London, United Kingdom",
      actor.provenance,
    );
    document.edits.selectedMedia = [
      { key: mediaCandidateKey(selected), purpose: "PERSON_IMAGE" },
    ];
    await update(() =>
      root.render(
        <FeaturedContributorsEditor
          document={document}
          candidate={materializeEditorial(document)}
          edits={document.edits}
          onChange={vi.fn()}
        />,
      ),
    );
    const crew = container.querySelector(
        'section[aria-label="Featured crew"]',
      )!,
      cast = container.querySelector('section[aria-label="Featured cast"]')!;
    expect(crew.querySelector('img[alt="Person 1"]')?.getAttribute("src")).toBe(
      "https://image.tmdb.org/t/p/w185/selected.jpg",
    );
    expect(cast.querySelector('img[alt="Person 4"]')?.getAttribute("src")).toBe(
      "https://image.tmdb.org/t/p/w185/actor.jpg",
    );
    expect(crew.querySelector('time[datetime="1970-04-12"]')?.textContent).toBe(
      "12 Apr 1970",
    );
    expect(crew.querySelector("dl")?.textContent).toContain("Pune, India");
    expect(cast.querySelector('time[datetime="1985-06-23"]')?.textContent).toBe(
      "23 Jun 1985",
    );
    expect(cast.querySelector("dl")?.textContent).toContain(
      "London, United Kingdom",
    );
    expect(crew.querySelectorAll("li")[1]!.textContent).toContain(
      "No image available",
    );
    await update(() =>
      crew
        .querySelector('img[alt="Person 1"]')!
        .dispatchEvent(new Event("error")),
    );
    expect(crew.querySelector('img[alt="Person 1"]')).toBeNull();
    expect(crew.querySelector("li")!.textContent).toContain(
      "No image available",
    );
    for (const [name, asset] of [
      ["Person 1", "selected"],
      ["Person 4", "actor"],
    ]) {
      await click(`Enlarge portrait of ${name}`);
      const dialog = container.querySelector<HTMLDialogElement>(
        `dialog[aria-label="Portrait of ${name}"]`,
      )!;
      expect(dialog.open).toBe(true);
      expect(dialog.querySelector("img")?.getAttribute("src")).toBe(
        `https://image.tmdb.org/t/p/w780/${asset}.jpg`,
      );
      await update(() => dialog.querySelector("button")!.click());
      expect(dialog.open).toBe(false);
    }
  });
  it("allows independent cast reorder and removal without replacing crew decisions", async () => {
    const document = initialEditorialDocument(
      contributorHandoff("MOVIE", [
        { id: "1", job: "Director" },
        { id: "4", job: null, type: "CAST", order: 0 },
        { id: "5", job: null, type: "CAST", order: 1 },
      ]),
    );
    function Editor() {
      const [edits, onChange] = useState(document.edits);
      return (
        <FeaturedContributorsEditor
          document={document}
          candidate={materializeEditorial({ ...document, edits })}
          edits={edits}
          onChange={onChange}
        />
      );
    }
    await update(() => root.render(<Editor />));
    await click("Move Person 5 up in featured cast");
    expect(
      container.querySelector('section[aria-label="Featured cast"] li')!
        .textContent,
    ).toContain("Person 5");
    expect(
      container.querySelector('section[aria-label="Featured crew"] li')!
        .textContent,
    ).toContain("Person 1");
    await click("Remove Person 4 from featured cast");
    await click("Remove Person 5 from featured cast");
    expect(container.textContent).toContain("No featured cast selected.");
    expect(
      container.querySelectorAll('section[aria-label="Featured crew"] li'),
    ).toHaveLength(1);
    await click("Add Person 4 recommendation to featured cast");
    expect(
      container.querySelectorAll('section[aria-label="Featured cast"] li'),
    ).toHaveLength(1);
    expect(
      container.querySelector(
        '[aria-label="Add Person 4 recommendation to featured cast"]',
      ),
    ).toBeNull();
  });
  it("keeps cast outside the automatic shortlist available for manual addition", async () => {
    const document = initialEditorialDocument(
      contributorHandoff(
        "MOVIE",
        Array.from({ length: 25 }, (_, index) => ({
          id: String(100 + index),
          job: null,
          type: "CAST",
          order: index,
        })),
      ),
    );
    function Editor() {
      const [edits, onChange] = useState(document.edits);
      return (
        <PeopleEditor
          document={document}
          candidate={materializeEditorial({ ...document, edits })}
          edits={edits}
          onChange={onChange}
        />
      );
    }
    await update(() => root.render(<Editor />));
    expect(
      container.querySelectorAll('section[aria-label="Featured cast"] li'),
    ).toHaveLength(12);
    await update(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Show more people")!
        .click(),
    );
    await update(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent?.includes("Person 120"))!
        .click(),
    );
    await update(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Add to featured cast")!
        .click(),
    );
    expect(
      container.querySelectorAll('section[aria-label="Featured cast"] li'),
    ).toHaveLength(13);
    expect(container.textContent).toContain("In featured cast");
    expect(
      container.querySelectorAll('section[aria-label="Featured crew"] li'),
    ).toHaveLength(0);
  });
  it("shows automatic recommendations and supports remove, reorder and individual restore", async () => {
    const document = initialEditorialDocument(contributorHandoff());
    function Editor() {
      const [edits, onChange] = useState(document.edits);
      return (
        <FeaturedContributorsEditor
          document={document}
          candidate={materializeEditorial({ ...document, edits })}
          edits={edits}
          onChange={onChange}
        />
      );
    }
    await update(() => root.render(<Editor />));
    expect(
      [
        ...container.querySelectorAll('section[aria-label="Featured crew"] li'),
      ].map((row) => row.textContent),
    ).toEqual([
      expect.stringContaining("Person 1"),
      expect.stringContaining("Person 2"),
    ]);
    await click("Move Person 2 up in featured crew");
    expect(
      container.querySelector('section[aria-label="Featured crew"] li')!
        .textContent,
    ).toContain("Person 2");
    await click("Remove Person 1 from featured crew");
    expect(
      container.querySelectorAll('section[aria-label="Featured crew"] li'),
    ).toHaveLength(1);
    expect(container.textContent).toContain("Credited movie director");
    await click("Add Person 1 recommendation to featured crew");
    expect(
      container.querySelectorAll('section[aria-label="Featured crew"] li'),
    ).toHaveLength(2);
    expect(
      container.querySelector(
        '[aria-label="Add Person 1 recommendation to featured crew"]',
      ),
    ).toBeNull();
    await click("Remove Person 1 from featured crew");
    await click("Remove Person 2 from featured crew");
    expect(container.textContent).toContain("No featured crew selected");
  });
  it("keeps nonrecommended crew available for explicit manual addition beside person details", async () => {
    const document = initialEditorialDocument(contributorHandoff());
    const onAddFeatured = vi.fn();
    function Editor() {
      const [edits, onChange] = useState(document.edits);
      return (
        <PeopleEditor
          document={document}
          candidate={materializeEditorial({ ...document, edits })}
          edits={edits}
          onChange={onChange}
          onAddFeatured={(next, identity) => {
            onAddFeatured(next, identity);
            onChange(next);
          }}
        />
      );
    }
    await update(() => root.render(<Editor />));
    await update(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent?.includes("Person 3"))!
        .click(),
    );
    await update(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Add to featured crew")!
        .click(),
    );
    expect(
      container.querySelectorAll('section[aria-label="Featured crew"] li'),
    ).toHaveLength(3);
    expect(
      [
        ...container.querySelectorAll('section[aria-label="Featured crew"] li'),
      ].at(-1)!.textContent,
    ).toContain("Executive Producer");
    expect(container.textContent).toContain("Person 4");
    expect(container.textContent).toContain("In featured crew");
    const person = document.source.people[2]!;
    expect(onAddFeatured).toHaveBeenCalledWith(
      expect.objectContaining({
        featuredCrew: [...document.edits.featuredCrew!, person.identity],
      }),
      person.identity,
    );
  });
  it("does not reset legacy drafts or add game contributors", async () => {
    const document = initialEditorialDocument(contributorHandoff());
    delete document.edits.featuredCrew;
    delete document.edits.featuredCast;
    const onChange = vi.fn();
    await update(() =>
      root.render(
        <FeaturedContributorsEditor
          document={document}
          candidate={document.source}
          edits={document.edits}
          onChange={onChange}
        />,
      ),
    );
    expect(
      container.querySelectorAll('section[aria-label="Featured crew"] li'),
    ).toHaveLength(0);
    expect(container.textContent).toContain("Person 1");
    expect(onChange).not.toHaveBeenCalled();
    const game = initialEditorialDocument(contributorHandoff("GAME"));
    await update(() =>
      root.render(
        <FeaturedContributorsEditor
          document={game}
          candidate={game.source}
          edits={game.edits}
          onChange={onChange}
        />,
      ),
    );
    expect(container.textContent).toBe("");
  });
});
