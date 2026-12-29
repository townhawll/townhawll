// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type {
  CatalogueArtworkCleanupResult,
  InactiveCatalogueArtwork,
} from "@townhawll/content/catalogue-editor-media";
import { InactiveArtwork } from "./inactive-artwork";

it("confirms and tracks a bulk cleanup using only eligible versions, and lets staff retry one failure", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  vi.stubGlobal(
    "confirm",
    vi.fn().mockReturnValueOnce(false).mockReturnValue(true),
  );
  const version = {
    assetId: "poster-slot",
    versionId: "poster",
    purpose: "POSTER",
    createdAt: "2026-01-01T00:00:00Z",
    state: "EXPIRED",
    expiresAt: null,
    blocked: null,
    knownBytes: "1234",
    personName: null,
    seasonNumber: null,
    previewUrl: null,
  } as const;
  const versions: InactiveCatalogueArtwork["versions"] = [
    version,
    {
      ...version,
      assetId: "hero-slot",
      versionId: "hero",
      purpose: "HERO_ART",
    },
    {
      ...version,
      versionId: "retained",
      state: "RETAINED",
      blocked: "WITHIN_RETENTION",
    },
  ];
  const removed = new Set<string>();
  const calls = vi.fn((_input: object) => undefined);
  const request = <T,>(body: object): Promise<T> => {
    calls(body);
    if ("versionId" in body && typeof body.versionId === "string") {
      const id = body.versionId;
      const previous = calls.mock.calls.filter(
        ([input]) => "versionId" in input && input.versionId === id,
      );
      const result: CatalogueArtworkCleanupResult =
        id === "hero" && previous.length === 1
          ? {
              ok: false,
              outcome: "PARTIAL",
              code: "PARTIAL_DELETION",
              retryable: true,
            }
          : { ok: true, outcome: "CLEANED", retryable: false };
      if (result.ok) removed.add(id);
      return Promise.resolve(result as T);
    }
    return Promise.resolve({
      maintenanceEnabled: true,
      versions: versions.filter(({ versionId }) => !removed.has(versionId)),
    } as T);
  };
  const update = (run: () => void) =>
    act(() => {
      run();
      return Promise.resolve();
    });
  const click = (text: string) =>
    update(() => {
      const button = [...container.querySelectorAll("button")].find(
        (node) => node.textContent === text,
      );
      if (!button) throw new Error(`Missing button: ${text}`);
      button.click();
    });
  try {
    await update(() =>
      root.render(
        <InactiveArtwork
          request={request}
          artworkRevision=""
          mediaBusy={false}
        />,
      ),
    );
    const section = container.querySelector("details")!;
    await update(() => {
      section.open = true;
      section.dispatchEvent(new Event("toggle"));
    });
    expect(container.textContent).toContain("2 eligible versions");
    await click("Delete all inactive artwork");
    expect(
      calls.mock.calls.filter(([input]) => "versionId" in input),
    ).toHaveLength(0);
    await click("Delete all inactive artwork");
    expect(container.textContent).toContain("1 version removed.");
    expect(container.textContent).toContain("Some files could not be removed");
    const targets = () =>
      calls.mock.calls.flatMap(([input]) =>
        "versionId" in input ? [input] : [],
      );
    expect(targets()).toEqual([
      {
        action: "cleanupArtwork",
        assetId: "poster-slot",
        versionId: "poster",
        confirmed: true,
      },
      {
        action: "cleanupArtwork",
        assetId: "hero-slot",
        versionId: "hero",
        confirmed: true,
      },
    ]);
    await click("Retry deletion");
    expect(targets()).toHaveLength(3);
    expect(removed).toEqual(new Set(["poster", "hero"]));
    expect(container.textContent).toContain("Protected for restoration");
  } finally {
    await update(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
