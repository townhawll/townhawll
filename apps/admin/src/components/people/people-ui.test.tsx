// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PersonDetails } from "@townhawll/content/people-contracts";
import { PeopleAddButton } from "./people-add-dialog";
import { PeopleRowActions } from "./people-row-actions";
import { PersonEditor } from "./person-editor";

const pushMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/content/people",
  useRouter: () => ({
    push: pushMock,
    replace: vi.fn(),
    refresh: refreshMock,
  }),
}));

function makePerson(overrides: Partial<PersonDetails> = {}): PersonDetails {
  return {
    id: "person-1",
    revision: "2026-12-26T10:00:00.000Z",
    name: "Denis Villeneuve",
    archivedAt: null,
    aliases: ["D. Villeneuve"],
    mappings: [{ provider: "TMDB", providerPersonId: "137427" }],
    creditCount: 2,
    canDeletePermanently: false,
    biography: "Canadian filmmaker.",
    birthday: "1967-10-03",
    deathday: null,
    placeOfBirth: "Bécancour, Quebec, Canada",
    credits: {
      items: [
        {
          id: "credit-1",
          type: "CREW",
          characterName: null,
          job: "Director",
          department: "Directing",
          displayOrder: 0,
          featuredOrder: 0,
          title: {
            id: "title-1",
            title: "Dune: Part Two",
            slug: "dune-part-two-2024",
            type: "MOVIE",
            publicationStatus: "PUBLISHED",
            deletedAt: null,
          },
        },
      ],
      page: 1,
      pageSize: 25,
      total: 2,
    },
    portrait: {
      assetId: "asset-1",
      lifecycleRevision: 1,
      currentVersionId: "ver-1",
      operationId: null,
      state: "ACTIVE",
      canRetry: false,
      failureCode: null,
      activeImage: {
        width: 500,
        height: 750,
        sourceByteSize: 50000,
        previewUrl: "https://media.example.test/portrait.webp",
        variants: [],
      },
      selectedPreviewUrl: null,
    },
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function findButton(text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === text,
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  return button;
}

function inputValue(
  input: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function ok(data: unknown) {
  return Response.json({ ok: true, data });
}

describe("PeopleAddButton", () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    pushMock.mockReset();
    refreshMock.mockReset();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("discovers TMDB people, flags already imported records, and imports new ones", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.includes("/api/content/people/discover")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              ok: true,
              data: {
                items: [
                  {
                    provider: "TMDB",
                    providerPersonId: "137427",
                    name: "Denis Villeneuve",
                    portraitUrl: null,
                    personId: "person-1",
                  },
                  {
                    provider: "TMDB",
                    providerPersonId: "525",
                    name: "Christopher Nolan",
                    portraitUrl: null,
                    personId: null,
                  },
                ],
                page: 1,
                nextPage: null,
              },
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            ok: true,
            data: { id: "person-2", revision: "2026-12-26T10:05:00.000Z" },
          }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    act(() => {
      root.render(<PeopleAddButton />);
    });
    await flush();

    const addBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add person"),
    );
    act(() => {
      addBtn?.click();
    });
    await flush();

    const searchInput = container.querySelector(
      'input[type="search"]',
    ) as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(searchInput, "Nolan");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const searchForm = searchInput.closest("form")!;
    act(() => {
      searchForm.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    await flush();

    expect(container.textContent).toContain("Already imported");
    expect(container.textContent).toContain("Christopher Nolan");

    const importBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Import",
    );
    act(() => {
      importBtn?.click();
    });
    await flush();

    expect(pushMock).toHaveBeenCalledWith("/content/people/person-2");
  });

  it("keeps paging tied to the submitted search and links a concurrent import conflict to its owner", async () => {
    const items = [
      {
        provider: "TMDB",
        providerPersonId: "525",
        name: "Result",
        portraitUrl: null,
        personId: null,
      },
    ];
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        url.includes("?")
          ? ok({
              items,
              page: /page=2/.test(url) ? 2 : 1,
              nextPage: /page=2/.test(url) ? null : 2,
            })
          : Response.json(
              {
                ok: false,
                code: "PROVIDER_IDENTITY_CONFLICT",
                error: "Already imported",
                personId: "winner",
              },
              { status: 409 },
            ),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    act(() => root.render(<PeopleAddButton />));
    act(() => findButton("Add person").click());
    const input = container.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!;
    inputValue(input, "Original");
    act(() => findButton("Search").click());
    await flush();
    inputValue(input, "Edited but not submitted");
    act(() => findButton("Next").click());
    await flush();
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/content/people/discover?q=Original&page=2",
    );
    act(() => findButton("Import").click());
    await flush();
    expect(
      container.querySelector('a[href="/content/people/winner"]')?.textContent,
    ).toBe("Open existing person");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("protects an unfinished manual form and creates quoted aliases as a single value", async () => {
    const confirm = vi.fn(() => false);
    const fetchMock = vi.fn((_url: string, _options: RequestInit) =>
      Promise.resolve(ok({ id: "new", revision: "r" })),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("confirm", confirm);
    act(() => root.render(<PeopleAddButton />));
    act(() => findButton("Add person").click());
    act(() => findButton("Create manually").click());
    inputValue(
      container.querySelector<HTMLInputElement>(
        'input[placeholder="Full canonical name"]',
      )!,
      "Person",
    );
    inputValue(
      container.querySelector<HTMLInputElement>("input[aria-invalid]")!,
      '"Last, First", Alternate',
    );
    act(() => findButton("Cancel").click());
    expect(confirm).toHaveBeenCalledOnce();
    act(() => findButton("Create person").click());
    await flush();
    expect(fetchMock.mock.calls[0]?.[1].body).toBe(
      JSON.stringify({
        action: "create",
        person: { name: "Person", aliases: ["Last, First", "Alternate"] },
      }),
    );
    expect(pushMock).toHaveBeenCalledWith("/content/people/new");
  });
});

describe("PersonEditor", () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    pushMock.mockReset();
    refreshMock.mockReset();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("enforces read-only permissions and explains blocked permanent deletion", async () => {
    act(() => {
      root.render(
        <PersonEditor
          initial={makePerson()}
          canEdit={false}
          canDelete={true}
        />,
      );
    });
    await flush();

    expect(container.textContent?.includes("Replace portrait")).toBe(false);
    expect(container.textContent).toContain(
      "Permanent deletion unavailable: Archive this person before permanent deletion.",
    );
    const saveBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save changes"),
    );
    expect(saveBtn).toBeUndefined();
  });

  it("polls portraitStatus while processing and stops once settled", async () => {
    vi.useFakeTimers();
    let polls = 0;
    const fetchMock = vi.fn(() => {
      polls += 1;
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            ok: true,
            data: {
              ...makePerson().portrait,
              state: polls >= 1 ? "ACTIVE" : "PROCESSING",
            },
          }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    act(() => {
      root.render(
        <PersonEditor
          initial={makePerson({
            portrait: {
              ...makePerson().portrait!,
              state: "PROCESSING",
              operationId: "11111111-1111-4111-8111-111111111111",
            },
          })}
          canEdit={true}
          canDelete={false}
        />,
      );
    });

    expect(container.textContent).toContain("Processing");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600);
    });
    expect(polls).toBe(1);
    expect(container.textContent).toContain("Active");

    // Advance again: polling should have stopped once state became ACTIVE
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5200);
    });
    expect(polls).toBe(1);
  });

  it("sends only edited fields, preserves comma aliases and guards catalogue navigation", async () => {
    const person = makePerson({ aliases: ["Last, First", 'Name "Nickname"'] });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const fetchMock = vi.fn((_url: string, init: RequestInit) =>
      Promise.resolve(
        init.method === "POST"
          ? ok({ id: person.id, revision: person.revision })
          : ok({ ...person, biography: "Edited" }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    act(() => root.render(<PersonEditor initial={person} canEdit canDelete />));
    expect(findButton("Save changes").disabled).toBe(true);
    inputValue(container.querySelector("textarea")!, "Edited");
    const credit = container.querySelector(
      'a[href="/content/catalogue/title-1"]',
    )!;
    const navigate = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    act(() => {
      credit.dispatchEvent(navigate);
    });
    expect(navigate.defaultPrevented).toBe(true);
    expect(confirm).toHaveBeenCalledOnce();
    act(() => findButton("Save changes").click());
    await flush();
    expect(fetchMock.mock.calls[0]?.[1].body).toBe(
      JSON.stringify({
        action: "update",
        revision: person.revision,
        changes: { biography: "Edited" },
      }),
    );
    expect(
      container.querySelector<HTMLInputElement>("input[aria-invalid]")?.value,
    ).toBe('"Last, First", "Name ""Nickname"""');
    expect(findButton("Save changes").disabled).toBe(true);
  });

  it("retains edits on a revision conflict and shows the media deletion blocker without linking deleted credits", async () => {
    const base = makePerson();
    const archived = makePerson({
      archivedAt: "2026-12-26T10:00:00.000Z",
      creditCount: 0,
      mappings: [],
    });
    act(() =>
      root.render(
        <PersonEditor key="archived" initial={archived} canEdit canDelete />,
      ),
    );
    expect(container.textContent).toContain(
      "Cannot permanently delete while portrait or other media records remain.",
    );
    const first = base.credits.items[0]!;
    base.credits.items = [
      {
        ...first,
        title: { ...first.title, deletedAt: "2026-12-26T10:00:00.000Z" },
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          Response.json(
            { ok: false, code: "CONFLICT", error: "This person changed." },
            { status: 409 },
          ),
        ),
      ),
    );
    act(() =>
      root.render(
        <PersonEditor key="active" initial={base} canEdit canDelete />,
      ),
    );
    expect(
      container.querySelector('a[href="/content/catalogue/title-1"]'),
    ).toBeNull();
    inputValue(container.querySelector("textarea")!, "Unsaved biography");
    act(() => findButton("Save changes").click());
    await flush();
    expect(container.querySelector("textarea")?.value).toBe(
      "Unsaved biography",
    );
    expect(findButton("Reload latest")).toBeTruthy();
  });

  it("waits for the restored person snapshot before accepting edits", async () => {
    const archived = makePerson({ archivedAt: "2026-12-26T10:00:00.000Z" });
    const restored = makePerson({
      revision: "2026-12-26T11:00:00.000Z",
      biography: "Restored biography",
    });
    let resolveDetails!: (response: Response) => void;
    const details = new Promise<Response>((resolve) => {
      resolveDetails = resolve;
    });
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return details;
      return Promise.resolve(
        ok({ id: restored.id, revision: restored.revision }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    act(() =>
      root.render(<PersonEditor initial={archived} canEdit canDelete />),
    );
    act(() => findButton("Restore person").click());
    inputValue(
      container.querySelector<HTMLInputElement>('[role="dialog"] input')!,
      "Restoring a valid record",
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[role="dialog"] button[type="submit"]',
        )!
        .click(),
    );
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(container.querySelector("textarea")?.disabled).toBe(true);

    await act(async () => {
      resolveDetails(ok(restored));
      await details;
    });
    const biography = container.querySelector("textarea")!;
    expect(biography.disabled).toBe(false);
    expect(biography.value).toBe(restored.biography);
    inputValue(biography, "New edit");
    act(() => findButton("Save changes").click());
    await flush();
    expect(JSON.parse(fetchMock.mock.calls[2]![1]!.body as string)).toEqual({
      action: "update",
      revision: restored.revision,
      changes: { biography: "New edit" },
    });
  });

  it("uses a null selection token for a legacy active portrait and can restore a retained version", async () => {
    const person = makePerson();
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      const input = JSON.parse(
        typeof init.body === "string" ? init.body : "{}",
      ) as { action: string };
      if (input.action === "discoverPortraits")
        return Promise.resolve(
          ok({
            status: "available",
            choices: [
              {
                key: "key",
                provider: "TMDB",
                previewUrl: null,
                largePreviewUrl: null,
                width: 400,
                height: 600,
                language: null,
              },
            ],
          }),
        );
      if (input.action === "portraitHistory")
        return Promise.resolve(
          ok([{ id: "retained", state: "RETAINED", canRollback: true }]),
        );
      return Promise.resolve(ok(person.portrait));
    });
    vi.stubGlobal("fetch", fetchMock);
    act(() => root.render(<PersonEditor initial={person} canEdit canDelete />));
    act(() => findButton("History").click());
    await flush();
    act(() => findButton("Restore").click());
    await flush();
    expect(fetchMock.mock.calls[1]?.[1].body).toBe(
      JSON.stringify({
        action: "rollbackPortrait",
        versionId: "retained",
        currentVersionId: "ver-1",
        revision: 1,
        confirmed: true,
      }),
    );
    const details = [...container.querySelectorAll("details")].find(
      (element) =>
        element.querySelector("summary")?.textContent === "Replace portrait",
    )!;
    act(() => {
      details.open = true;
      findButton("Find provider artwork").click();
    });
    await flush();
    expect(container.textContent).toContain("TMDB");
    act(() => findButton("Use image").click());
    act(() => findButton("Queue selected image").click());
    await flush();
    expect(fetchMock.mock.calls[3]?.[1].body).toBe(
      JSON.stringify({
        action: "selectPortrait",
        assetId: "asset-1",
        revision: 1,
        selectionId: null,
        key: "key",
      }),
    );
  });

  it("waits for each portrait status check, reports a failure and can retry processing", async () => {
    vi.useFakeTimers();
    const portrait = {
      ...makePerson().portrait!,
      state: "PROCESSING",
      operationId: "queued",
    };
    let finishFirstCheck!: () => void;
    const first = new Promise<Response>((resolve) => {
      finishFirstCheck = () =>
        resolve(
          Response.json(
            {
              ok: false,
              code: "UNAVAILABLE",
              error: "Processor status unavailable",
            },
            { status: 503 },
          ),
        );
    });
    const fetchMock = vi
      .fn((_url: string, _init: RequestInit) =>
        Promise.resolve(ok({ ...portrait, state: "QUEUED" })),
      )
      .mockImplementationOnce(() => first)
      .mockResolvedValueOnce(
        ok({
          ...portrait,
          state: "FAILED",
          canRetry: true,
          failureCode: "UPLOAD_FAILED",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    act(() =>
      root.render(
        <PersonEditor
          initial={makePerson({ portrait })}
          canEdit
          canDelete={false}
        />,
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishFirstCheck();
      await Promise.resolve();
    });
    expect(container.textContent).toContain("Processor status unavailable");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(container.textContent).toContain(
      "The image could not be uploaded to storage.",
    );
    await act(async () => {
      findButton("Retry processing").click();
      await Promise.resolve();
    });
    expect(fetchMock.mock.calls[2]?.[1].body).toBe(
      JSON.stringify({ action: "retryPortrait", operationId: "queued" }),
    );
  });

  it("dismisses the row menu with Escape and submits a confirmed lifecycle action with the audit reason", async () => {
    const person = { ...makePerson(), portraitUrl: null };
    const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(ok({ id: person.id, revision: person.revision })),
    );
    vi.stubGlobal("fetch", fetchMock);
    act(() => root.render(<PeopleRowActions person={person} canDelete />));
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    act(() => trigger.click());
    expect(
      container.querySelector('[role="menu"]')?.classList.contains("fixed"),
    ).toBe(true);
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(container.querySelector('[role="menu"]')).toBeNull();
    act(() => trigger.click());
    act(() => findButton("Archive person").click());
    expect(findButton("Archive person").disabled).toBe(true);
    inputValue(
      container.querySelector<HTMLInputElement>('[role="dialog"] input')!,
      "Reviewed duplicate",
    );
    act(() => findButton("Archive person").click());
    await flush();
    expect(fetchMock.mock.calls[0]?.[1].body).toBe(
      JSON.stringify({
        action: "archive",
        revision: person.revision,
        confirmed: true,
        reason: "Reviewed duplicate",
      }),
    );
    expect(refreshMock).toHaveBeenCalledOnce();
  });

  it("leaves navigation keys in the lifecycle dialog's audit reason alone", () => {
    act(() =>
      root.render(
        <PeopleRowActions
          person={{ ...makePerson(), portraitUrl: null }}
          canDelete
        />,
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    act(() => trigger.click());
    act(() => findButton("Archive person").click());
    const reason = container.querySelector<HTMLInputElement>(
      '[role="dialog"] input',
    )!;
    for (const key of ["Home", "End", "ArrowDown", "ArrowUp"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        reason.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
      expect(container.querySelector('[role="menu"]')).toBeNull();
    }
  });
});
