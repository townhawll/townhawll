import { describe, it, expect } from "vitest";
import type { TitleDetailsCandidate } from "@townhawll/integrations/catalogue-candidates";
import type {
  MediaCandidate,
  VideoCandidate,
} from "@townhawll/integrations/contracts";
import {
  recommendCatalogueMedia,
  videoCandidateKey,
} from "@townhawll/integrations/selection";
import { handoff, personFixture } from "./fixtures.ts";
import {
  initialEditorialDocument,
  materializeEditorial,
  editorialField,
  values,
  missing,
  validateEditorialEdits,
  editorialMediaOptions,
  acceptedEditorialSubmission,
  currentEditorialEdits,
  withEditorialPerson,
} from "./document.ts";
import {
  indiaWatchProviders,
  parseEditorialVideoUrl,
  editorialProviderVideos,
} from "./policy.ts";
import { reviewEditorialDocument } from "./service.ts";

describe("editorial product policies", () => {
  it("requires explicit taxonomy selections while keeping suggestions and previous explicit edits", () => {
    const source = handoff(),
      provenance = source.candidate.title.mappings[0]!;
    const genre = {
      identity: {
        provider: "TMDB" as const,
        entity: "genre" as const,
        id: "18",
      },
      name: "Drama",
      provenance,
    };
    source.candidate.genres = editorialField([genre], provenance);
    source.candidate.keywords = editorialField(
      [
        {
          ...genre,
          identity: { ...genre.identity, entity: "keyword" },
          name: "Space",
        },
      ],
      provenance,
    );
    const document = initialEditorialDocument(source);
    expect(values(materializeEditorial(document).genres)).toEqual([]);
    expect(values(materializeEditorial(document).keywords)).toEqual([]);
    expect(values(document.source.genres)).toHaveLength(1);
    document.edits.changes.genres = editorialField([genre], provenance);
    expect(values(materializeEditorial(document).genres)).toEqual([genre]);
  });
  it.each([
    [
      "https://youtu.be/abcdefghijk",
      { platform: "YouTube", externalKey: "abcdefghijk" },
    ],
    [
      "https://www.youtube.com/watch?v=abcdefghijk&t=20",
      { platform: "YouTube", externalKey: "abcdefghijk" },
    ],
    [
      "https://player.vimeo.com/video/12345",
      { platform: "Vimeo", externalKey: "12345" },
    ],
    ["javascript:alert(1)", null],
    ["https://youtube.com.evil.test/watch?v=abcdefghijk", null],
    ["http://localhost/private", null],
    ["https://user:password@youtube.com/watch?v=abcdefghijk", null],
    ["https://youtube.com/shorts/abcdefghijk", null],
  ])("validates a supported video link %s", (input, expected) =>
    expect(parseEditorialVideoUrl(input)).toEqual(expected),
  );
  it("retains manually added videos and edited labels through validation and accepted handoff", () => {
    const document = initialEditorialDocument(handoff());
    document.edits.changes.title = {
      isAnime: editorialField(false, document.source.title.mappings[0]!),
    };
    document.edits.customVideos = [
      {
        platform: "YouTube",
        externalKey: "abcdefghijk",
        label: "Official trailer",
        type: "TRAILER",
      },
    ];
    document.edits.selectedVideos = ["YouTube:abcdefghijk"];
    document.edits.primaryVideoKey = "YouTube:abcdefghijk";
    document.edits.videoLabels = [
      { key: "YouTube:abcdefghijk", label: "Main trailer", type: "TEASER" },
    ];
    expect(validateEditorialEdits(document, document.edits)).toBeTruthy();
    expect(
      reviewEditorialDocument(document, {
        exact: [],
        possible: [],
        truncated: false,
      }).errors,
    ).toEqual([]);
    expect(
      acceptedEditorialSubmission(document).candidate.title.videos,
    ).toMatchObject({
      value: [
        {
          name: "Main trailer",
          type: { value: "TEASER" },
          sourceType: "EDITORIAL",
          official: missing,
        },
      ],
    });
    document.edits.customVideos.push({ ...document.edits.customVideos[0]! });
    expect(() => validateEditorialEdits(document, document.edits)).toThrow();
  });
  it("rejects forged video labels, malformed IDs and movie gameplay", () => {
    const document = initialEditorialDocument(handoff());
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        videoLabels: [{ key: "forged", label: "Trailer", type: "TRAILER" }],
      }),
    ).toThrow();
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        customVideos: [
          {
            platform: "YouTube",
            externalKey: "not-an-id",
            label: "Trailer",
            type: "TRAILER",
          },
        ],
      }),
    ).toThrow();
    document.edits.customVideos = [
      {
        platform: "YouTube",
        externalKey: "abcdefghijk",
        label: "Gameplay",
        type: "GAMEPLAY",
      },
    ];
    document.edits.selectedVideos = ["YouTube:abcdefghijk"];
    expect(() => validateEditorialEdits(document, document.edits)).toThrow();
  });
  it("shows at most one suggested video per important category, preserving saved selections", () => {
    const source = handoff("GAME"),
      provenance = source.candidate.title.mappings[0]!;
    const videos: VideoCandidate[] = Array.from({ length: 15 }, (_, index) => ({
      platform: "YouTube",
      externalKey: `abcdefghij${index.toString(36)}`,
      name: `Official trailer ${index}`,
      providerVideoId: null,
      type: editorialField("TRAILER", provenance),
      official: missing,
      languageCode: missing,
      provenance,
    }));
    source.candidate.title.videos = editorialField(videos, provenance);
    source.candidate.recommendations = recommendCatalogueMedia(
      source.candidate,
    );
    const document = initialEditorialDocument(source);
    expect(editorialProviderVideos(document)).toHaveLength(1);
    document.edits.selectedVideos = [videoCandidateKey(videos[5]!)];
    expect(editorialProviderVideos(document).map((v) => v.key)).toContain(
      videoCandidateKey(videos[5]!),
    );
  });
  it("rechecks saved provider choices against current title matching", () => {
    const source = handoff("SERIES");
    const provenance = source.candidate.title.mappings[0]!;
    source.candidate.title.title = "Blue Planet II";
    source.candidate.title.videos = editorialField(
      [
        {
          platform: "YouTube",
          externalKey: "kAphgHhlteM",
          providerVideoId: null,
          name: "Blue Planet II Official Trailer 2 | BBC Earth",
          type: editorialField("TRAILER", provenance),
          official: editorialField(true, provenance),
          languageCode: missing,
          provenance,
        },
      ],
      provenance,
    );
    source.candidate.recommendations = recommendCatalogueMedia(
      source.candidate,
    );
    source.candidate.title.title = "Planet Earth II";
    const document = initialEditorialDocument(source);
    document.edits.selectedVideos = ["YouTube:kAphgHhlteM"];
    document.edits.primaryVideoKey = "YouTube:kAphgHhlteM";
    expect(editorialProviderVideos(document)).toEqual([]);
    expect(acceptedEditorialSubmission(document).selectedVideos).toEqual([]);
  });
  it("keeps a selected provider season promo, even when resuming a draft that marked it primary", () => {
    const source = handoff("SERIES");
    const provenance = source.candidate.title.mappings[0]!;
    source.candidate.title.title = "Mirzapur";
    source.candidate.title.videos = editorialField(
      ["Mirzapur Official Trailer", "Mirzapur Season 3 - Official Trailer"].map(
        (name, index) => ({
          platform: "YouTube",
          externalKey: index === 0 ? "abcdefghijk" : "33o3s4Vs4Sw",
          providerVideoId: null,
          name,
          type: editorialField("TRAILER", provenance),
          official: editorialField(true, provenance),
          languageCode: missing,
          provenance,
        }),
      ),
      provenance,
    );
    source.candidate.recommendations = recommendCatalogueMedia(
      source.candidate,
    );
    const document = initialEditorialDocument(source);
    document.edits.selectedVideos = ["YouTube:33o3s4Vs4Sw"];
    document.edits.primaryVideoKey = "YouTube:33o3s4Vs4Sw";
    expect(editorialProviderVideos(document).map(({ key }) => key)).toEqual([
      "YouTube:abcdefghijk",
      "YouTube:33o3s4Vs4Sw",
    ]);
    expect(currentEditorialEdits(document).primaryVideoKey).toBeNull();
    expect(acceptedEditorialSubmission(document).selectedVideos).toEqual([
      "YouTube:33o3s4Vs4Sw",
    ]);
  });
  it("keeps only India mainstream availability, deduplicates brand aliases without inventing availability", () => {
    const source = handoff(),
      provenance = source.candidate.title.mappings[0]!;
    type Row = Extract<
      TitleDetailsCandidate["watchProviders"],
      { state: "known" }
    >["value"][number];
    const row = (name: string, id: string, regionCode = "IN"): Row => ({
      identity: { provider: "TMDB", entity: "watch_provider", id },
      name,
      regionCode,
      accessType: "SUBSCRIPTION",
      sourceUrl: null,
      logoUrl: null,
      displayPriority: null,
      attribution: "JustWatch",
      provenance,
    });
    const rows = [
      row("Netflix", "1"),
      row("Netflix", "1", "US"),
      row("Hotstar", "2"),
      row("JioHotstar", "3"),
      row("Disney+ Hotstar", "4"),
      row("Amazon Prime Video", "5"),
      row("Sony LIV", "6"),
      row("Zee5", "7"),
      row("Apple TV+", "8"),
      row("YouTube", "9"),
      row("Crunchyroll", "10"),
      row("Unlisted Service", "11"),
      row("Apple TV", "12"),
    ];
    expect(indiaWatchProviders(rows).map((p) => p.name)).toEqual([
      "Netflix",
      "JioHotstar",
      "Prime Video",
      "SonyLIV",
      "ZEE5",
      "Apple TV+",
      "YouTube",
      "Crunchyroll",
    ]);
    source.candidate.watchProviders = editorialField(rows, provenance);
    const document = initialEditorialDocument(source);
    expect(values(materializeEditorial(document).watchProviders)).toHaveLength(
      8,
    );
    expect(values(document.source.watchProviders)).toHaveLength(rows.length);
  });
  it("uses the title poster for single-season series and exposes separate posters only for multiple seasons", () => {
    const source = handoff("SERIES"),
      provenance = source.candidate.title.mappings[0]!;
    const image: MediaCandidate = {
      owner: {
        kind: "SEASON",
        identity: { provider: "TMDB", entity: "season", id: "20" },
      },
      purpose: "POSTER",
      sourceType: "POSTER",
      providerAssetId: "/poster.jpg",
      sourceUrl: "https://image.tmdb.org/t/p/original/poster.jpg",
      width: 800,
      height: 1200,
      languageCode: null,
      provenance,
    };
    source.candidate.seasons = editorialField(
      [
        {
          identity: image.owner.identity,
          seriesIdentity: source.candidate.title.identity,
          seasonNumber: 1,
          name: "Season 1",
          airDate: missing,
          episodeCount: missing,
          media: editorialField([image], provenance),
          provenance,
        },
      ],
      provenance,
    );
    expect(
      editorialMediaOptions(source.candidate).some(
        (o) => o.image.owner.kind === "SEASON",
      ),
    ).toBe(false);
    if (source.candidate.title.type !== "SERIES") throw new Error();
    source.candidate.title.metadata.numberOfSeasons = editorialField(
      2,
      provenance,
    );
    expect(
      editorialMediaOptions(source.candidate).some(
        (o) => o.image.owner.kind === "SEASON",
      ),
    ).toBe(true);
  });
  it("preserves manual person corrections when new provider or canonical details arrive", () => {
    const source = handoff(),
      person = personFixture();
    source.candidate.people = [person];
    const document = initialEditorialDocument(source);
    document.edits.changes.people = [{ ...person, name: "Corrected name" }];
    const enriched = {
      ...person,
      biography: editorialField("Complete biography", person.provenance),
      birthday: editorialField("1970-01-02", person.provenance),
      detailStatus: "AVAILABLE" as const,
    };
    const next = withEditorialPerson(document, {
      person: enriched,
      existingPersonId: "canonical-person",
    });
    expect(materializeEditorial(next).people[0]).toMatchObject({
      name: "Corrected name",
      biography: { value: "Complete biography" },
      birthday: { value: "1970-01-02" },
    });
    expect(validateEditorialEdits(next, next.edits)).toBeTruthy();
    expect(next.source.people[0]?.name).toBe("Example Actor");
  });
});
