import { describe, expect, it } from "vitest";
import { watchUrlSchema } from "@townhawll/integrations/catalogue-candidates";
import {
  watchUrlError,
  manualWatchAvailabilitySchema,
} from "./watch-availability.ts";
import {
  initialEditorialDocument,
  editorialField,
  materializeEditorial,
  acceptedEditorialSubmission,
  validateEditorialEdits,
  values,
} from "./editorial/document.ts";
import { editorialDocumentSchema } from "./editorial/contracts.ts";
import { validateImportSubmission } from "./validation.ts";
import { handoff } from "./editorial/fixtures.ts";

function fixture() {
  const source = handoff(),
    provenance = source.candidate.title.mappings[0]!;
  source.candidate.watchProviders = editorialField(
    [
      {
        identity: { provider: "TMDB", entity: "watch_provider", id: "8" },
        name: "Netflix",
        regionCode: "IN",
        accessType: "SUBSCRIPTION",
        sourceUrl: "https://www.themoviedb.org/movie/123/watch?locale=IN",
        logoUrl: null,
        displayPriority: 1,
        attribution: "JustWatch",
        provenance,
      },
    ],
    provenance,
  );
  return initialEditorialDocument(source);
}
describe("optional direct watch URLs", () => {
  it.each([
    ["Netflix", "https://www.netflix.com/title/80000001"],
    ["Prime Video", "https://www.primevideo.com/detail/EXAMPLE"],
    ["YouTube", "https://www.youtube.com/watch?v=abcdefghijk"],
    ["YouTube", "https://youtu.be/abcdefghijk"],
    ["JioHotstar", "https://www.hotstar.com/in/movies/example/123"],
    ["Disney+ Hotstar", "https://www.hotstar.com/in/movies/example/123"],
    ["Apple TV+", "https://tv.apple.com/in/movie/example/123"],
  ])("accepts a valid %s destination", (name, url) => {
    expect(watchUrlError(name, url)).toBeNull();
    expect(watchUrlSchema.parse(url)).toBe(url);
  });
  it.each([undefined, null, "", "   "])(
    "allows a missing or cleared URL: %s",
    (watchUrl) => {
      expect(
        manualWatchAvailabilitySchema.parse({
          watchProviderId: "existing-provider",
          regionCode: "IN",
          accessType: "RENT",
          watchUrl,
        }).watchUrl,
      ).toBe(watchUrl === undefined ? undefined : null);
    },
  );
  it.each([
    "http://www.netflix.com/title/1",
    "javascript:alert(1)",
    "data:text/html,hello",
    "file:///tmp/video",
    "/title/1",
    "https:netflix.com/title/1",
    "https://user:password@netflix.com/title/1",
    "https://netflix.com:8443/title/1",
    "https://netflix.com/" + "x".repeat(2048),
  ])("rejects unsafe, relative or oversized URLs", (url) => {
    expect(watchUrlSchema.safeParse(url).success).toBe(false);
  });
  it.each([
    "https://netflix.com.evil.test/title/1",
    "https://evilnetflix.com/title/1",
    "https://www.themoviedb.org/movie/123/watch",
  ])("rejects a different platform or source page", (url) => {
    expect(watchUrlError("Netflix", url)).toBeTruthy();
  });
  it("preserves manual corrections through serialization and a refreshed source without converting source URLs", () => {
    const document = fixture();
    const original = structuredClone(document.source.watchProviders);
    expect(
      values(materializeEditorial(document).watchProviders)[0],
    ).not.toHaveProperty("watchUrl");
    document.edits.changes.watchProviders = editorialField(
      values(original).map((row) => ({
        ...row,
        watchUrl: "https://www.netflix.com/title/80000001",
      })),
      document.source.title.mappings[0]!,
    );
    document.edits = validateEditorialEdits(document, document.edits);
    const resumed = editorialDocumentSchema.parse(
      JSON.parse(JSON.stringify(document)),
    );
    const refreshed = structuredClone(resumed);
    if (refreshed.source.watchProviders.state === "known")
      refreshed.source.watchProviders.value[0]!.displayPriority = 5;
    expect(
      values(materializeEditorial(refreshed).watchProviders)[0]?.watchUrl,
    ).toBe("https://www.netflix.com/title/80000001");
    const submission = acceptedEditorialSubmission(resumed);
    expect(validateImportSubmission(submission).valid).toBe(true);
    expect(values(submission.candidate.watchProviders)[0]).toMatchObject({
      watchUrl: "https://www.netflix.com/title/80000001",
      sourceUrl: "https://www.themoviedb.org/movie/123/watch?locale=IN",
      displayPriority: 1,
    });
    expect(document.source.watchProviders).toEqual(original);
    const cleared = structuredClone(resumed.edits);
    if (cleared.changes.watchProviders?.state === "known")
      cleared.changes.watchProviders.value[0]!.watchUrl = "";
    const saved = validateEditorialEdits(resumed, cleared);
    expect(saved.changes.watchProviders).toMatchObject({
      value: [{ watchUrl: null }],
    });
  });
  it("retains manual canonical provider references and supports removing entries without creating catalogue data", () => {
    const document = fixture();
    document.edits.manualWatchProviders = [
      {
        watchProviderId: "existing-provider",
        regionCode: "US",
        accessType: "BUY",
        watchUrl: "https://www.youtube.com/watch?v=abcdefghijk",
      },
    ];
    document.edits = validateEditorialEdits(document, document.edits);
    const resumed = editorialDocumentSchema.parse(
      JSON.parse(JSON.stringify(document)),
    );
    const submission = acceptedEditorialSubmission(resumed);
    expect(submission.manualWatchProviders).toEqual(
      document.edits.manualWatchProviders,
    );
    const report = validateImportSubmission(submission);
    expect(report.valid && report.data.manualWatchProviders).toEqual(
      document.edits.manualWatchProviders,
    );
    const removed = validateEditorialEdits(resumed, {
      ...resumed.edits,
      manualWatchProviders: [],
      changes: {
        watchProviders: editorialField([], resumed.source.title.mappings[0]!),
      },
    });
    expect(removed.manualWatchProviders).toEqual([]);
    expect(removed.changes.watchProviders).toMatchObject({ value: [] });
  });
  it("rejects duplicate entries, unsafe destinations, forged provider metadata and invalid access/regions", () => {
    const document = fixture();
    const row = values(document.source.watchProviders)[0]!;
    for (const rows of [
      [row, row],
      [{ ...row, watchUrl: "https://evil.test/title" }],
      [{ ...row, sourceUrl: "https://evil.test/source" }],
      [
        {
          ...row,
          name: "Unknown platform",
          watchUrl: "https://evil.test/title",
        },
      ],
    ]) {
      expect(() =>
        validateEditorialEdits(document, {
          ...document.edits,
          changes: {
            watchProviders: editorialField(
              rows,
              document.source.title.mappings[0]!,
            ),
          },
        }),
      ).toThrow();
    }
    const manual = {
      watchProviderId: "existing-provider",
      regionCode: "IN",
      accessType: "RENT",
    };
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        manualWatchProviders: [manual, manual],
      }),
    ).toThrow();
    for (const patch of [
      { regionCode: "india" },
      { regionCode: "in" },
      { accessType: "UNKNOWN" },
      { name: "Arbitrary provider" },
    ])
      expect(
        manualWatchAvailabilitySchema.safeParse({ ...manual, ...patch })
          .success,
      ).toBe(false);
  });
});
