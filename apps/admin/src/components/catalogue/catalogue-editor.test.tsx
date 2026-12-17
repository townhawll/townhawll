// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogueEditor as Title } from "@townhawll/content/catalogue-editor";
import { CanonicalCatalogueEditor } from "./catalogue-editor";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("../editorial/media-processing-status", () => ({
  MediaProcessingStatus: () => null,
}));

vi.mock("../game-content/game-child-manager", () => ({
  GameChildManager: () => <div>GameChildManagerMock</div>,
}));

function makeTitle(overrides: Partial<Title> = {}): Title {
  return {
    id: "title-1",
    type: "GAME",
    slug: "grand-theft-auto-v",
    publicationStatus: "DRAFT",
    reviewStatus: "APPROVED",
    ageRatingSource: "MANUAL",
    blockers: [],
    posterUrl: "https://media.example.test/poster.webp",
    posterPending: false,
    revision: "2026-12-15T10:00:00.000Z",
    details: {
      title: "Grand Theft Auto V",
      originalTitle: null,
      overview: "Open world game.",
      isAnime: false,
      release: { precision: "YEAR", year: 2013 },
    },
    rating: {
      normalizedAgeRating: "M",
      effectiveCertification: "M",
      effectiveCertificationCountry: "US",
      effectiveCertificationSystem: "ESRB",
    },
    movie: null,
    series: null,
    game: {
      gameType: "MAIN_GAME",
      releaseStatus: "RELEASED",
      modes: ["SINGLE_PLAYER"],
      primaryLanguageCode: "en",
      audioLanguageCodes: ["en"],
    },
    aliases: [],
    genres: [],
    keywords: [],
    companies: [],
    credits: [],
    people: [],
    franchises: [],
    platforms: [],
    relations: [],
    incomingRelations: [],
    seasons: [],
    completion: {
      mainStoryMinutes: null,
      mainPlusExtraMinutes: null,
      completionistMinutes: null,
    },
    requirements: [],
    availability: [],
    videos: [],
    unifiedPublishCandidates: [],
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

describe("CanonicalCatalogueEditor unified publication", () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps catalogue fields editable during a single readiness check", async () => {
    const initial = makeTitle();
    let resolveReadiness!: (value: Response) => void;
    const response = new Promise<Response>((resolve) => {
      resolveReadiness = resolve;
    });
    const fetchMock = vi.fn(() => response);
    vi.stubGlobal("fetch", fetchMock);
    act(() =>
      root.render(
        <CanonicalCatalogueEditor
          initial={initial}
          taxonomy={[]}
          canEdit
          canEditBiography={false}
          canReview
          canPublish
          canDelete={false}
          publicUrl="/games/grand-theft-auto-v"
        />,
      ),
    );
    await flush();
    const readiness = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Check readiness",
    )!;
    act(() => {
      readiness.click();
      readiness.click();
    });
    const title = container.querySelector<HTMLInputElement>(
      'input[value="Grand Theft Auto V"]',
    )!;
    expect(title.disabled).toBe(false);
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(title, "Title edited during readiness check");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    resolveReadiness(Response.json({ data: initial }));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(title.value).toBe("Title edited during readiness check");
    expect(readiness.disabled).toBe(false);
    expect(container.textContent).toContain("Unsaved changes");
  });

  it("opens unified confirmation dialog with reviewed children and submits expectedImportedChildIds", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(
            makeTitle({
              publicationStatus: "PUBLISHED",
              unifiedPublishCandidates: [],
            }),
          ),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const initial = makeTitle({
      unifiedPublishCandidates: [
        {
          id: "ver-1",
          destination: "GAME_VERSION",
          name: "Grand Theft Auto V Enhanced",
        },
        {
          id: "ed-1",
          destination: "GAME_EDITION",
          name: "Special Edition",
        },
      ],
    });

    act(() => {
      root.render(
        <CanonicalCatalogueEditor
          initial={initial}
          taxonomy={[]}
          canEdit
          canEditBiography={false}
          canReview
          canPublish
          canDelete={false}
          publicUrl="/games/grand-theft-auto-v"
        />,
      );
    });
    await flush();

    const publishBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Publish title",
    );
    expect(publishBtn).toBeDefined();
    act(() => {
      publishBtn?.click();
    });
    await flush();

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Publish Grand Theft Auto V");
    expect(dialog?.textContent).toContain("Grand Theft Auto V Enhanced");
    expect(dialog?.textContent).toContain("Special Edition");
    expect(dialog?.textContent).toContain("1 game · 1 version · 1 edition");

    const publishAllBtn = Array.from(
      dialog?.querySelectorAll("button") ?? [],
    ).find((btn) => btn.textContent?.trim() === "Publish all");
    expect(publishAllBtn).toBeDefined();
    act(() => {
      publishAllBtn?.click();
    });
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(init.body as string)).toStrictEqual({
      action: "publish",
      confirmed: true,
      expectedImportedChildIds: ["ver-1", "ed-1"],
      revision: "2026-12-15T10:00:00.000Z",
    });
  });

  it("uses standard confirm flow when no unifiedPublishCandidates exist", async () => {
    const confirmMock = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmMock);
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(makeTitle({ publicationStatus: "PUBLISHED" })),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    act(() => {
      root.render(
        <CanonicalCatalogueEditor
          initial={makeTitle({ unifiedPublishCandidates: [] })}
          taxonomy={[]}
          canEdit
          canEditBiography={false}
          canReview
          canPublish
          canDelete={false}
          publicUrl="/games/grand-theft-auto-v"
        />,
      );
    });
    await flush();

    const publishBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Publish title",
    );
    act(() => {
      publishBtn?.click();
    });
    await flush();

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(confirmMock).toHaveBeenCalledWith(
      "Publish this title to the public catalogue?",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
