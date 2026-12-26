// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type {
  EditorialArtwork,
  EditorialArtworkHistory,
} from "@townhawll/content/editorial-media";
import { MediaProcessingStatus } from "./media-processing-status";

it("previews and selects discovered artwork before queuing the canonical slot", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const showModal = vi
    .spyOn(HTMLDialogElement.prototype, "showModal")
    .mockImplementation(function (this: HTMLDialogElement) {
      this.open = true;
    });
  const status: EditorialArtwork = {
    posterReady: false,
    items: [],
    additions: [],
    missingArtwork: [{ id: "season", purpose: "POSTER", label: "Season 2" }],
  };
  const artwork = {
    key: "provider-image",
    provider: "TMDB",
    previewUrl: "https://image.tmdb.org/t/p/w185/poster.jpg",
    largePreviewUrl: "https://image.tmdb.org/t/p/w780/poster.jpg",
    width: 800,
    height: 1200,
    language: null,
  };
  const calls = vi.fn((_: object) => undefined);
  const request = <T,>(body: object) => {
    calls(body);
    const output =
      "action" in body && body.action === "discoverArtwork"
        ? { status: "partial", choices: [artwork] }
        : status;
    return Promise.resolve(output as T);
  };
  const update = (run: () => void) =>
    act(() => {
      run();
      return Promise.resolve();
    });
  function button(label: string) {
    const control = [...container.querySelectorAll("button")].find(
      (node) =>
        node.textContent === label || node.getAttribute("aria-label") === label,
    );
    if (!control) throw new Error(`Missing control: ${label}`);
    return control;
  }
  try {
    await update(() =>
      root.render(
        <MediaProcessingStatus
          draftId="title"
          request={request}
          allowProviderUrl
        />,
      ),
    );
    container.querySelectorAll("details").forEach((details) => {
      details.open = true;
    });
    await update(() => button("Find provider artwork").click());
    expect(calls).toHaveBeenCalledWith({
      action: "discoverArtwork",
      id: "title",
      purpose: "POSTER",
      assetId: null,
      seasonId: "season",
    });
    expect(container.textContent).toContain(
      "Some provider images could not be loaded",
    );
    expect(button("Queue selected image").disabled).toBe(true);
    await update(() => button("Inspect TMDB image 1").click());
    expect(container.querySelector("dialog")?.open).toBe(true);
    expect(
      container.querySelector("dialog img")?.getAttribute("src"),
    ).toContain("/w780/");
    await update(() => button("Close").click());
    await update(() => button("Use image").click());
    expect(button("Selected").getAttribute("aria-pressed")).toBe("true");
    expect(
      calls.mock.calls.some(
        ([body]) => "action" in body && body.action === "selectProviderArtwork",
      ),
    ).toBe(false);
    await update(() => button("Queue selected image").click());
    expect(calls).toHaveBeenCalledWith({
      action: "selectProviderArtwork",
      id: "title",
      purpose: "POSTER",
      seasonId: "season",
      assetId: null,
      revision: null,
      selectionId: null,
      key: artwork.key,
    });
  } finally {
    await update(() => root.unmount());
    container.remove();
    showModal.mockRestore();
  }
});

it.each(["empty", "error"] as const)(
  "replaces the artwork placeholder with the %s state after fetching",
  async (outcome) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const update = (run: () => void) =>
      act(() => {
        run();
        return Promise.resolve();
      });
    let finish!: () => void;
    const pending = new Promise<EditorialArtwork>((resolve, reject) => {
      finish = () => {
        if (outcome === "error") reject(new Error("Artwork unavailable"));
        else resolve({ posterReady: false, items: [], additions: [] });
      };
    });
    const request = <T,>() => pending as Promise<T>;
    try {
      await update(() => {
        root.render(
          <MediaProcessingStatus draftId="title" request={request} />,
        );
      });
      const status = container.querySelector('[role="status"]');
      expect(status?.textContent).toBe("Loading artwork status…");
      expect(status?.querySelector('[aria-hidden="true"]')).not.toBeNull();

      await update(finish);
      expect(container.textContent).not.toContain("Loading artwork status…");
      if (outcome === "error") {
        expect(container.querySelector('[role="alert"]')?.textContent).toBe(
          "Artwork status could not be refreshed.",
        );
      } else {
        expect(container.textContent).toContain("No artwork selected.");
      }
    } finally {
      await update(() => root.unmount());
      container.remove();
    }
  },
);

it("queues retained artwork in bulk without requiring a source URL", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const calls = vi.fn();
  const request = <T,>(body: object) => {
    calls(body);
    const status: EditorialArtwork = {
      posterReady: false,
      items: [],
      additions: [],
      missingArtwork: [
        { id: "person", purpose: "PERSON_IMAGE", label: "Actor" },
      ],
    };
    const output =
      "action" in body && body.action === "processMissingArtwork"
        ? { ...status, missingArtwork: [], queuedMissingArtwork: 1 }
        : status;
    return Promise.resolve(output as T);
  };
  const update = (run: () => void) =>
    act(() => {
      run();
      return Promise.resolve();
    });
  try {
    await update(() =>
      root.render(
        <MediaProcessingStatus
          draftId="title"
          request={request}
          allowProviderUrl
        />,
      ),
    );
    const button = [...container.querySelectorAll("button")].find(
      (node) => node.textContent === "Process missing artwork",
    )!;
    await update(() => button.click());
    expect(calls).toHaveBeenCalledWith({
      action: "processMissingArtwork",
      id: "title",
    });
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Queued 1",
    );
    expect(container.textContent).toContain(
      "Publication blocker: the title poster needs active CARD and MASTER variants.",
    );
  } finally {
    await update(() => root.unmount());
    container.remove();
  }
});

it("keeps the active preview during replacement, shows stored sizes and confirms rollback", async () => {
  vi.useFakeTimers();
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  const modal = vi
    .spyOn(HTMLDialogElement.prototype, "showModal")
    .mockImplementation(function (this: HTMLDialogElement) {
      this.open = true;
    });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const item: EditorialArtwork["items"][number] = {
    id: "artwork",
    purpose: "POSTER",
    personName: undefined,
    seasonNumber: undefined,
    lifecycleRevision: 2,
    currentVersionId: "active-version",
    operationId: "replacement",
    state: "PROCESSING",
    active: true,
    canManage: true,
    canRetry: false,
    failureCode: undefined,
    selectedPreviewUrl: "https://image.tmdb.org/t/p/w342/replacement.jpg",
    choices: [],
    activeImage: {
      previewUrl: "https://example.test/active.webp",
      originalUrl: "https://image.tmdb.org/t/p/original/active.jpg",
      sourceWidth: 800,
      sourceHeight: 1200,
      sourceByteSize: 100_000,
      variants: [
        {
          type: "CARD",
          width: 400,
          height: 600,
          byteSize: 10_000,
          url: "https://example.test/card.webp",
        },
        {
          type: "MASTER",
          width: 800,
          height: 1200,
          byteSize: 30_000,
          url: "https://example.test/master.webp",
        },
      ],
    },
  };
  const history: EditorialArtworkHistory = [
    {
      id: "retired",
      replacedAt: "2026-12-01T00:00:00Z",
      expiresAt: "2026-12-31T00:00:00Z",
      canRollback: true,
      state: "RETAINED",
      unavailableReason: null,
      previewUrl: "https://example.test/older.webp",
    },
  ];
  const calls = vi.fn();
  let state: EditorialArtwork = {
    posterReady: true,
    items: [item],
    additions: [],
  };
  const request = <T,>(body: object) => {
    calls(body);
    const output =
      "action" in body && body.action === "mediaHistory" ? history : state;
    return Promise.resolve(output as T);
  };
  async function update(run: () => void) {
    await act(() => {
      run();
      return Promise.resolve();
    });
  }
  async function click(label: string) {
    const button = [...container.querySelectorAll("button")].find(
      (node) => node.textContent === label,
    );
    if (!button) throw new Error(`Missing button: ${label}`);
    await update(() => button.click());
  }
  try {
    await update(() =>
      root.render(<MediaProcessingStatus draftId="draft" request={request} />),
    );
    expect(
      container
        .querySelector('img[alt="Active optimized artwork"]')
        ?.getAttribute("src"),
    ).toBe("https://example.test/active.webp");
    expect(
      container
        .querySelector('img[alt="Selected provider artwork"]')
        ?.getAttribute("src"),
    ).toContain("replacement.jpg");
    expect(container.textContent).toContain("Previous artwork active");
    expect(container.textContent).toContain("40.0 KB · 60.0% smaller");
    await click("Compare quality");
    const dialog = container.querySelector("dialog")!;
    const original = dialog.querySelector<HTMLImageElement>(
      'img[alt="Original provider image"]',
    )!;
    const optimized = () =>
      dialog.querySelector<HTMLImageElement>('img[alt="Optimized R2 image"]');
    expect(original.getAttribute("src")).toBe(item.activeImage?.originalUrl);
    expect(original.getAttribute("src")).not.toBe(item.selectedPreviewUrl);
    expect(optimized()?.getAttribute("src")).toContain("master.webp");
    expect(dialog.textContent).toContain("30.0 KB · 70.0% smaller");
    await click("CARD");
    expect(optimized()?.getAttribute("src")).toContain("card.webp");
    expect(dialog.textContent).toContain("10.0 KB · 90.0% smaller");
    const zoom = dialog.querySelector<HTMLButtonElement>(
      'button[aria-label="Zoom in"]',
    )!;
    await update(() => zoom.click());
    expect(original.style.transform).toContain("scale(1.5)");
    expect(optimized()?.style.transform).toBe(original.style.transform);
    await update(() => original.dispatchEvent(new Event("load")));
    await update(() =>
      original.parentElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      ),
    );
    expect(original.style.transform).toContain("translate(6%");
    expect(optimized()?.style.transform).toBe(original.style.transform);
    await update(() => optimized()?.dispatchEvent(new Event("error")));
    expect(dialog.textContent).toContain("Image could not be loaded");
    expect(original.isConnected).toBe(true);
    await update(() => dialog.dispatchEvent(new Event("close")));
    state = {
      ...state,
      items: [
        {
          ...item,
          state: "FAILED",
          canRetry: true,
          failureCode: "UPLOAD_FAILED",
        },
      ],
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(container.textContent).toContain("could not be uploaded");
    await click("Retry");
    expect(calls).toHaveBeenCalledWith({
      action: "retryMedia",
      id: "draft",
      operationId: "replacement",
    });
    await click("Version history");
    expect(container.textContent).toContain("Retained until");
    await click("Restore");
    expect(calls).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "rollbackMedia" }),
    );
    confirm.mockReturnValue(true);
    await click("Restore");
    expect(calls).toHaveBeenCalledWith({
      action: "rollbackMedia",
      id: "draft",
      assetId: "artwork",
      versionId: "retired",
      revision: 2,
      currentVersionId: "active-version",
      confirmed: true,
    });
  } finally {
    await update(() => root.unmount());
    container.remove();
    modal.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
