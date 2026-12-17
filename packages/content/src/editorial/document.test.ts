import { describe, expect, it } from "vitest";
import {
  initialEditorialDocument,
  materializeEditorial,
  validateEditorialEdits,
  editorialMediaOptions,
  selectEditorialMedia,
  acceptedEditorialSubmission,
  editorialField,
  missing,
  values,
  editorialRequirements,
  editorialIssueStep,
  editorialContentChanged,
  editorialPersonPortrait,
} from "./document.ts";
import { reviewEditorialDocument, duplicateFingerprint } from "./service.ts";
import {
  EDITORIAL_STEPS,
  editorialDocumentSchema,
  readSavedEditorialDocument,
} from "./contracts.ts";
import {
  mediaCandidateKey,
  recommendCatalogueMedia,
} from "@townhawll/integrations/selection";
import type { MediaCandidate } from "@townhawll/integrations/contracts";
import { handoff, personFixture } from "./fixtures.ts";
import type { DuplicateCheckResult } from "../contracts.ts";
import { normalizeSteamApp } from "../../../integrations/src/providers/steam/normalize.ts";
import { validateImportSubmission } from "../validation.ts";

const clear: DuplicateCheckResult = {
  exact: [],
  possible: [],
  truncated: false,
};
describe("editorial documents", () => {
  it("excludes retired artwork from resumed drafts and rejects new logo selections", () => {
    const document = initialEditorialDocument(handoff("MOVIE"));
    const { identity } = document.source.title;
    const provenance = document.source.title.mappings[0]!;
    const poster = {
      owner: { kind: "TITLE", identity },
      purpose: "POSTER",
      sourceType: "POSTER",
      providerAssetId: "/poster.jpg",
      sourceUrl: "https://image.tmdb.org/t/p/original/poster.jpg",
      width: 400,
      height: 600,
      languageCode: null,
      provenance,
    } satisfies MediaCandidate;
    document.source.title.media = editorialField([poster], provenance);
    const selection = {
      key: editorialMediaOptions(document.source)[0]!.key,
      purpose: "POSTER",
    } as const;
    const retired = { key: "retired-key", purpose: "LOGO" };
    const stored = {
      ...document,
      source: {
        ...document.source,
        title: {
          ...document.source.title,
          media: editorialField(
            [poster, { ...poster, purpose: "LOGO", sourceType: "LOGO" }],
            provenance,
          ),
        },
      },
      edits: { ...document.edits, selectedMedia: [selection, retired] },
    };
    expect(editorialDocumentSchema.safeParse(stored).success).toBe(false);
    const resumed = readSavedEditorialDocument(stored);
    expect(resumed.source.title.media).toMatchObject({ value: [poster] });
    expect(stored.edits.selectedMedia).toContainEqual(retired);
    expect(
      editorialMediaOptions(resumed.source).map(({ purpose }) => purpose),
    ).toEqual(["POSTER"]);
    const accepted = acceptedEditorialSubmission(resumed);
    expect(accepted.selectedMedia).toEqual([selection]);
    expect(
      validateImportSubmission({ ...accepted, selectedMedia: [retired] }).valid,
    ).toBe(false);
  });

  it("blocks an assessed wordmark submitted as otherwise eligible hero art", () => {
    const document = initialEditorialDocument(handoff("MOVIE"));
    const { identity } = document.source.title;
    const provenance = document.source.title.mappings[0]!;
    const image = {
      owner: { kind: "TITLE", identity },
      purpose: "HERO_ART",
      sourceType: "BACKDROP",
      providerAssetId: "/wordmark.png",
      sourceUrl: "https://image.tmdb.org/t/p/original/wordmark.png",
      width: 1920,
      height: 1080,
      languageCode: null,
      provenance,
    } satisfies MediaCandidate;
    document.source.title.media = editorialField([image], provenance);
    const key = mediaCandidateKey(image);
    document.source.recommendations = recommendCatalogueMedia(document.source, {
      evidence: {
        media: [
          { key, method: "review", signals: { composition: "LOGO_CARD" } },
        ],
      },
    });
    document.edits.selectedMedia = [{ key, purpose: "HERO_ART" }];
    expect(editorialMediaOptions(document.source)).toEqual([]);
    expect(
      validateEditorialEdits(document, document.edits).selectedMedia,
    ).toEqual([]);
    const accepted = acceptedEditorialSubmission(document);
    expect(accepted.selectedMedia).toEqual([]);
    expect(
      validateImportSubmission({
        ...accepted,
        candidate: document.source,
        selectedMedia: document.edits.selectedMedia,
      }).errors,
    ).toContainEqual({
      code: "INVALID_MEDIA_REFERENCE",
      path: "selectedMedia",
    });
  });

  it("preserves an explicit rating through draft resume and provider refresh, then recalculates on reset", () => {
    const document = initialEditorialDocument(handoff("MOVIE"));
    const provenance = document.source.title.mappings[0]!;
    const certification = {
      certification: "R",
      system: "MPA",
      country: "US",
      provenance,
    };
    document.source.title.certifications = editorialField(
      [certification],
      provenance,
    );
    expect(materializeEditorial(document).title.ageRating).toMatchObject({
      value: {
        normalizedAgeRating: "18+",
        source: "AUTOMATIC",
        effectiveCertification: "R",
      },
    });
    document.edits.changes.title = {
      ageRatingOverride: { bucket: "7+", system: "MPA", country: "US" },
    };
    document.edits = validateEditorialEdits(document, document.edits);
    const resumed = editorialDocumentSchema.parse(
      JSON.parse(JSON.stringify(document)),
    );
    resumed.source.title.certifications = editorialField(
      [
        {
          ...certification,
          certification: "12",
          system: "BBFC",
          country: "GB",
        },
      ],
      provenance,
    );
    expect(
      acceptedEditorialSubmission(resumed).candidate.title.ageRating,
    ).toMatchObject({
      value: {
        normalizedAgeRating: "7+",
        source: "MANUAL",
        effectiveCertification: null,
        effectiveCertificationSystem: null,
        effectiveCertificationCountry: null,
      },
    });
    resumed.edits.changes.title = {
      ageRatingOverride: {
        bucket: "16+",
        certification: "MA15+",
        country: "AU",
        system: "ACB",
        reason: "Editorial decision",
        evidence: "Reviewed the regional listing.",
      },
    };
    expect(materializeEditorial(resumed).title.ageRating).toMatchObject({
      value: {
        normalizedAgeRating: "16+",
        source: "MANUAL",
        effectiveCertification: "MA15+",
        effectiveCertificationCountry: "AU",
        effectiveCertificationSystem: "ACB",
      },
    });
    delete resumed.edits.changes.title.ageRatingOverride;
    expect(materializeEditorial(resumed).title.ageRating).toMatchObject({
      value: {
        normalizedAgeRating: "13+",
        source: "AUTOMATIC",
        effectiveCertification: "12",
      },
    });
  });

  it("uses only a person's eligible portraits and prefers the explicitly selected one", () => {
    const person = personFixture(),
      image = (id: string): MediaCandidate => ({
        owner: { kind: "PERSON", identity: person.identity },
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
        providerAssetId: `/${id}.jpg`,
        sourceUrl: `https://image.tmdb.org/t/p/original/${id}.jpg`,
        width: 300,
        height: 450,
        languageCode: null,
        provenance: person.provenance,
      });
    const first = image("first"),
      chosen = image("chosen");
    person.media = editorialField(
      [
        {
          ...image("wrong-owner"),
          owner: {
            kind: "PERSON",
            identity: { provider: "TMDB", entity: "person", id: "999" },
          },
        },
        {
          ...image("unsafe"),
          sourceUrl: "https://untrusted.example/portrait.jpg",
        },
        first,
        chosen,
      ],
      person.provenance,
    );
    expect(editorialPersonPortrait(person, [])).toEqual(first);
    const key = editorialMediaOptions({
      ...handoff().candidate,
      people: [person],
    }).find(
      (option) => option.image.providerAssetId === chosen.providerAssetId,
    )!.key;
    expect(
      editorialPersonPortrait(person, [{ key, purpose: "PERSON_IMAGE" }]),
    ).toEqual(chosen);
    expect(editorialPersonPortrait(undefined, [])).toBeNull();
    expect(
      editorialPersonPortrait({ ...person, media: missing }, []),
    ).toBeNull();
  });
  it("distinguishes wizard progress from content and proposal decisions", () => {
    const before = initialEditorialDocument(handoff()).edits;
    expect(
      editorialContentChanged(before, {
        ...before,
        visitedSteps: [1, 2, 3],
        completedSteps: [1, 2],
      }),
    ).toBe(false);
    expect(
      editorialContentChanged(before, {
        ...before,
        canonical: { ...before.canonical, title: "A manual correction" },
      }),
    ).toBe(true);
    expect(
      editorialContentChanged(before, {
        ...before,
        aiReviews: [
          {
            operationId: crypto.randomUUID(),
            revision: 1,
            overview: "ACCEPTED",
            genres: [],
            keywords: [],
          },
        ],
      }),
    ).toBe(true);
  });
  it("saves unresolved overviews but requires an explicit source at review and upgrades legacy manual edits", () => {
    const document = initialEditorialDocument(handoff());
    document.source.title.overview = editorialField(
      "A provider description for explicit review and source selection.",
      document.source.title.mappings[0]!,
    );
    expect(
      validateEditorialEdits(document, document.edits).overviewSelection,
    ).toBeNull();
    expect(
      reviewEditorialDocument(document, clear).errors.map(
        (issue) => issue.code,
      ),
    ).toContain("OVERVIEW_SELECTION_REQUIRED");
    delete document.edits.overviewSelection;
    document.edits.changes.title = {
      overview: editorialField(
        "A manually edited overview from an older saved draft.",
        document.source.title.mappings[0]!,
      ),
    };
    const edits = validateEditorialEdits(document, document.edits);
    expect(edits.overviewSelection).toEqual({
      source: "CUSTOM",
      operationId: null,
    });
    expect(edits.changes.title!.overview).toEqual(
      document.edits.changes.title.overview,
    );
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "allows saving an unfinished %s but requires an explicit anime decision at final review",
    (type) => {
      const candidateHandoff = handoff(type);
      if (candidateHandoff.candidate.title.type === "GAME")
        candidateHandoff.candidate.title.metadata.gameType = "MAIN_GAME";
      const document = initialEditorialDocument(candidateHandoff);
      expect(validateEditorialEdits(document, document.edits)).toEqual(
        document.edits,
      );
      expect(document.edits.changes.title?.isAnime).toBeUndefined();
      const issue = {
        code: "ANIME_SELECTION_REQUIRED",
        path: "changes.title.isAnime",
      };
      const review = reviewEditorialDocument(document, clear);
      expect(review.ready).toBe(false);
      expect(review.errors).toContainEqual(issue);
      expect(editorialIssueStep(issue.path)).toBe(1);
      for (const choice of [true, false]) {
        document.edits.changes.title = {
          isAnime: editorialField(choice, document.source.title.mappings[0]!),
        };
        expect(
          reviewEditorialDocument(document, clear).errors,
        ).not.toContainEqual(issue);
        expect(reviewEditorialDocument(document, clear).ready).toBe(true);
      }
      expect(() =>
        validateEditorialEdits(document, {
          ...document.edits,
          changes: { title: { isAnime: { state: "known", value: "false" } } },
        }),
      ).toThrow();
    },
  );
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "requires an explicit %s editorial choice regardless of provider metadata",
    (type) => {
      const candidateHandoff = handoff(type);
      if (candidateHandoff.candidate.title.type === "GAME")
        candidateHandoff.candidate.title.metadata.gameType = "MAIN_GAME";
      const document = initialEditorialDocument(candidateHandoff);
      const provenance = document.source.title.mappings[0]!;
      const genreIdentity =
        type === "GAME"
          ? ({ provider: "IGDB", entity: "genre", id: "12" } as const)
          : ({ provider: "TMDB", entity: "genre", id: "16" } as const);
      document.source.title.isAnime = missing;
      document.source.genres = editorialField(
        [
          {
            identity: genreIdentity,
            name: type === "GAME" ? "Adventure" : "Animation",
            provenance,
          },
        ],
        provenance,
      );
      document.source.keywords = editorialField(
        type === "GAME"
          ? []
          : [
              {
                identity: { provider: "TMDB", entity: "keyword", id: "1" },
                name: "anime",
                provenance,
              },
            ],
        provenance,
      );
      if (document.source.title.type !== "GAME") {
        document.source.title.metadata.originalLanguageCode = editorialField(
          "ja",
          provenance,
        );
      }
      const original = structuredClone(document.source);
      const restored = editorialDocumentSchema.parse(
        JSON.parse(JSON.stringify(document)),
      );
      expect(
        acceptedEditorialSubmission(restored).candidate.title.isAnime,
      ).toMatchObject({ state: "missing", reason: "NOT_PROVIDED" });
      for (const choice of [true, false]) {
        restored.edits.changes.title = {
          isAnime: editorialField(choice, provenance),
        };
        restored.edits = validateEditorialEdits(restored, restored.edits);
        const saved = editorialDocumentSchema.parse(
          JSON.parse(JSON.stringify(restored)),
        );
        expect(
          acceptedEditorialSubmission(saved).candidate.title.isAnime,
        ).toMatchObject({
          value: choice,
          certainty: "PROVIDED",
          evidence: ["EDITORIAL_EDIT"],
        });
      }
      restored.edits.changes.title = { isAnime: missing };
      expect(materializeEditorial(restored).title.isAnime).toEqual(missing);
      expect(document.source).toEqual(original);
    },
  );
  it("ignores outdated anime inferences while preserving explicit editorial decisions", () => {
    const document = initialEditorialDocument(handoff("MOVIE"));
    const provenance = document.source.title.mappings[0]!;
    if (document.source.title.type !== "MOVIE")
      throw new Error("Expected movie");
    document.source.title.metadata.originalLanguageCode = editorialField(
      "ja",
      provenance,
    );
    document.source.title.metadata.productionCountryCodes = editorialField(
      ["JP"],
      provenance,
    );
    document.source.title.isAnime = {
      state: "known",
      value: true,
      provenance,
      certainty: "INFERRED",
      evidence: ["Japanese animation under previous policy."],
    };
    document.source.genres = editorialField(
      [
        {
          identity: { provider: "TMDB", entity: "genre", id: "16" },
          name: "Animation",
          provenance,
        },
      ],
      provenance,
    );
    for (const keywords of [
      ["anime", "3d animation"],
      ["anime", "2d animation", "cgi"],
      ["anime"],
    ] as const) {
      document.source.keywords = editorialField(
        keywords.map((name, index) => ({
          identity: {
            provider: "TMDB" as const,
            entity: "keyword" as const,
            id: String(index + 1),
          },
          name,
          provenance,
        })),
        provenance,
      );
      const original = structuredClone(document.source);
      const inferred =
        acceptedEditorialSubmission(document).candidate.title.isAnime;
      expect(inferred).toMatchObject({ state: "missing" });
      for (const choice of [true, false]) {
        const overridden = {
          ...document,
          edits: {
            ...document.edits,
            changes: { title: { isAnime: editorialField(choice, provenance) } },
          },
        };
        expect(
          acceptedEditorialSubmission(overridden).candidate.title.isAnime,
        ).toMatchObject({ value: choice, evidence: ["EDITORIAL_EDIT"] });
      }
      expect(document.source).toEqual(original);
    }
  });
  it.each(["MOVIE", "SERIES"] as const)(
    "retains normalized %s country codes through save parsing and accepted handoff",
    (type) => {
      const candidateHandoff = handoff(type);
      if (candidateHandoff.candidate.title.type === "GAME")
        candidateHandoff.candidate.title.metadata.gameType = "MAIN_GAME";
      const document = initialEditorialDocument(candidateHandoff);
      const source = document.source.title.mappings[0]!;
      const original = structuredClone(document.source);
      for (const { codes, expected } of [
        { codes: ["in", "US", "uk", "IN"], expected: ["IN", "US", "GB"] },
        { codes: ["SU"], expected: ["SU"] },
        { codes: [], expected: [] },
      ]) {
        document.edits = validateEditorialEdits(document, {
          ...document.edits,
          changes:
            type === "MOVIE"
              ? {
                  movie: {
                    productionCountryCodes: editorialField(codes, source),
                  },
                }
              : {
                  series: { originCountryCodes: editorialField(codes, source) },
                },
        });
        const restored = editorialDocumentSchema.parse(
          JSON.parse(JSON.stringify(document)),
        );
        const title = acceptedEditorialSubmission(restored).candidate.title;
        if (title.type === "GAME") throw new Error("Expected screen title");
        const countries =
          title.type === "MOVIE"
            ? title.metadata.productionCountryCodes
            : title.metadata.originCountryCodes;
        expect(countries).toMatchObject({
          value: expected,
        });
      }
      expect(document.source).toEqual(original);
      expect(() =>
        validateEditorialEdits(document, {
          ...document.edits,
          changes:
            type === "MOVIE"
              ? {
                  movie: {
                    productionCountryCodes: editorialField(["ZZ"], source),
                  },
                }
              : {
                  series: {
                    originCountryCodes: editorialField(["ZZ"], source),
                  },
                },
        }),
      ).toThrow();
    },
  );
  it("normalizes and deduplicates manual audio selections without evidence, including legacy game drafts", () => {
    const candidateHandoff = handoff("GAME");
    if (candidateHandoff.candidate.title.type === "GAME")
      candidateHandoff.candidate.title.metadata.gameType = "MAIN_GAME";
    const document = initialEditorialDocument(candidateHandoff);
    const source = document.source.title.mappings[0]!;
    document.edits = validateEditorialEdits(document, {
      ...document.edits,
      changes: {
        title: { isAnime: editorialField(false, source) },
        gameMetadata: {
          primaryLanguageCode: editorialField("English", source),
          audioLanguageCodes: editorialField(
            ["English", "EN", "Hindi", "pt_BR"],
            source,
          ),
        },
      },
    });
    const restored = editorialDocumentSchema.parse(
      JSON.parse(JSON.stringify(document)),
    );
    const title = acceptedEditorialSubmission(restored).candidate.title;
    if (title.type !== "GAME") throw new Error("Expected game");
    expect(title.metadata.primaryLanguageCode).toMatchObject({ value: "en" });
    expect(title.metadata.audioLanguageCodes).toMatchObject({
      value: ["en", "hi", "pt-BR"],
    });
    expect(reviewEditorialDocument(restored, clear).errors).toEqual([]);
    if (document.source.title.type !== "GAME") throw new Error("Expected game");
    delete document.source.title.metadata.audioLanguageCodes;
    expect(editorialDocumentSchema.safeParse(document).success).toBe(true);
    document.edits = validateEditorialEdits(document, {
      ...document.edits,
      changes: {
        gameMetadata: {
          audioLanguageCodes: editorialField([], source),
          primaryLanguageCode: missing,
        },
      },
    });
    const cleared = materializeEditorial(document).title;
    if (cleared.type !== "GAME") throw new Error("Expected game");
    expect(cleared.metadata.audioLanguageCodes).toMatchObject({ value: [] });
    expect(cleared.metadata.primaryLanguageCode).toEqual(missing);
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        changes: {
          gameMetadata: {
            audioLanguageCodes: editorialField(["Subtitles"], source),
          },
        },
      }),
    ).toThrow();
  });
  it.each(["MOVIE", "SERIES"] as const)(
    "allows %s audio-language edits without an evidence URL and retains them through draft serialization",
    (type) => {
      const candidateHandoff = handoff(type);
      if (candidateHandoff.candidate.title.type === "GAME")
        candidateHandoff.candidate.title.metadata.gameType = "MAIN_GAME";
      const document = initialEditorialDocument(candidateHandoff);
      const source = document.source.title.mappings[0]!;
      const original = structuredClone(document.source);
      for (const codes of [["hi"], ["ta", "te"], []]) {
        const metadata = {
          originalLanguageCode: editorialField("en", source),
          dubbedLanguageCodes: editorialField(codes, source),
        };
        document.edits = validateEditorialEdits(document, {
          ...document.edits,
          changes:
            type === "MOVIE"
              ? {
                  title: { isAnime: editorialField(false, source) },
                  movie: metadata,
                }
              : {
                  title: { isAnime: editorialField(false, source) },
                  series: metadata,
                },
        });
        const restored = editorialDocumentSchema.parse(
          JSON.parse(JSON.stringify(document)),
        );
        const accepted = acceptedEditorialSubmission(restored).candidate.title;
        expect(accepted.type).toBe(type);
        if (accepted.type === "GAME")
          throw new Error("Expected screen metadata");
        expect(accepted.metadata.originalLanguageCode).toMatchObject({
          value: "en",
        });
        expect(accepted.metadata.dubbedLanguageCodes).toMatchObject({
          value: codes,
        });
        expect(reviewEditorialDocument(restored, clear).errors).toEqual([]);
      }
      document.edits = validateEditorialEdits(document, {
        ...document.edits,
        changes:
          type === "MOVIE"
            ? {
                movie: {
                  originalLanguageCode: missing,
                  dubbedLanguageCodes: missing,
                },
              }
            : {
                series: {
                  originalLanguageCode: missing,
                  dubbedLanguageCodes: missing,
                },
              },
      });
      const cleared = materializeEditorial(document).title;
      if (cleared.type === "GAME") throw new Error("Expected screen metadata");
      expect(cleared.metadata.originalLanguageCode).toEqual(missing);
      expect(cleared.metadata.dubbedLanguageCodes).toEqual(missing);
      expect(document.source).toEqual(original);
      expect(() =>
        validateEditorialEdits(document, {
          ...document.edits,
          changes:
            type === "MOVIE"
              ? {
                  movie: {
                    dubbedLanguageCodes: editorialField(["not a code"], source),
                  },
                }
              : {
                  series: {
                    dubbedLanguageCodes: editorialField(["not a code"], source),
                  },
                },
        }),
      ).toThrow();
    },
  );
  it("preserves an editor's anime correction independently of provider inference", () => {
    const document = initialEditorialDocument(handoff("MOVIE"));
    const source = document.source.title.mappings[0]!;
    document.source.title.isAnime = {
      state: "known",
      value: true,
      provenance: source,
      certainty: "INFERRED",
      evidence: ["Animation genre.", "Japanese original language."],
    };
    document.edits.changes.title = { isAnime: editorialField(false, source) };
    document.edits = validateEditorialEdits(document, document.edits);
    const restored = editorialDocumentSchema.parse(
      JSON.parse(JSON.stringify(document)),
    );
    expect(
      acceptedEditorialSubmission(restored).candidate.title.isAnime,
    ).toMatchObject({
      value: false,
      certainty: "PROVIDED",
      evidence: ["EDITORIAL_EDIT"],
    });
    expect(restored.source.title.isAnime).toMatchObject({
      value: true,
      certainty: "INFERRED",
    });
  });
  it.each(["SERIES", "SHARED_UNIVERSE", "FRANCHISE"] as const)(
    "retains editorial franchise type %s through draft serialization and accepted handoff",
    (type) => {
      const document = initialEditorialDocument(handoff("MOVIE"));
      const source = document.source.title.mappings[0]!;
      const references = [
        {
          identity: {
            provider: "TMDB",
            entity: "collection",
            id: "1",
          } as const,
          name: "Deadpool",
          type,
          provenance: source,
        },
        {
          identity: {
            provider: "TMDB",
            entity: "collection",
            id: "2",
          } as const,
          name: "MCU",
          type: "SHARED_UNIVERSE" as const,
          provenance: source,
        },
      ];
      const original = editorialField(
        references.map(({ type: _type, ...reference }) => reference),
        source,
      );
      document.source.franchises = structuredClone(original);
      expect(materializeEditorial(document).franchises).toMatchObject({
        value: [],
      });
      expect(
        acceptedEditorialSubmission(document).candidate.franchises,
      ).toMatchObject({ value: [] });
      document.edits.changes.franchises = editorialField(references, source);
      document.edits = validateEditorialEdits(document, document.edits);
      const restored = editorialDocumentSchema.parse(
        JSON.parse(JSON.stringify(document)),
      );
      const candidate = materializeEditorial(restored);
      expect(candidate.franchises).toMatchObject({
        state: "known",
        value: references,
      });
      expect(
        acceptedEditorialSubmission(restored).candidate.franchises,
      ).toEqual(candidate.franchises);
      expect(document.source.franchises).toEqual(original);
    },
  );
  it("accepts legacy unclassified franchise references and rejects invalid classifications", () => {
    const document = initialEditorialDocument(handoff());
    const source = document.source.title.mappings[0]!;
    const reference = {
      identity: { provider: "TMDB", entity: "collection", id: "1" } as const,
      name: "Collection",
      provenance: source,
    };
    document.source.franchises = editorialField([reference], source);
    document.edits.changes.franchises = editorialField([reference], source);
    expect(
      validateEditorialEdits(document, document.edits).changes.franchises,
    ).toMatchObject({ state: "known", value: [reference] });
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        changes: {
          franchises: editorialField(
            [{ ...reference, type: "CROSSOVER" }],
            source,
          ),
        },
      }),
    ).toThrow();
  });
  it("allows unfinished requirement rows but never hands them off as fabricated specifications", () => {
    const document = initialEditorialDocument(handoff("GAME"));
    document.edits.changes.requirements = [
      {
        platform: "WINDOWS",
        tier: "MINIMUM",
        os: null,
        cpu: null,
        gpu: null,
        ramMb: null,
        storageMb: null,
        directX: null,
        additionalNotes: null,
        rawText: "",
        source: "EDITORIAL",
      },
    ];
    expect(validateEditorialEdits(document, document.edits)).toBeTruthy();
    expect(editorialRequirements(document)).toEqual([]);
    expect(reviewEditorialDocument(document, clear).warnings).toContainEqual({
      code: "EMPTY_REQUIREMENT_TIERS_OMITTED",
      path: "changes.requirements",
    });
    document.edits.changes.requirements[0]!.ramMb = 8192;
    expect(editorialRequirements(document)[0]?.ramMb).toBe(8192);
  });
  it.each([
    ["Grand Theft Auto V", "Grand Theft Auto V Legacy", "271590"],
    [
      "The Witcher 3: Wild Hunt",
      "The Witcher 3: Wild Hunt — Remastered",
      "292030",
    ],
  ])(
    "keeps requirements for %s storefront variants as reference only",
    (title, name, id) => {
      const source = handoff("GAME");
      source.candidate.title.title = title;
      const supplement = normalizeSteamApp(
        {
          steam_appid: Number(id),
          name,
          type: "game",
          pc_requirements: {
            minimum: "<p>Storage: 60 SSD GB available space</p>",
          },
        },
        { provider: "STEAM", entity: "app", id },
        source.generatedAt,
        "US",
      );
      source.gameSupplement = supplement;
      const document = initialEditorialDocument(source);
      expect(supplement.systemRequirements).toMatchObject({
        state: "known",
        value: [{ storageMb: 61440 }],
      });
      expect(editorialRequirements(document)).toEqual([]);
      if (supplement.systemRequirements.state !== "known")
        throw Error("Expected storefront requirements");
      const {
        provenance: _provenance,
        originalText: _originalText,
        ...row
      } = supplement.systemRequirements.value[0]!;
      document.edits.changes.requirements = [row];
      expect(editorialRequirements(document)).toEqual([]);
      document.edits.changes.requirements = [{ ...row, source: "EDITORIAL" }];
      expect(editorialRequirements(document)).toHaveLength(1);
    },
  );
  it("retains requirements for the exact storefront version and rejects conflicting platform evidence", () => {
    const source = handoff("GAME");
    source.candidate.title.title = "Grand Theft Auto V Enhanced";
    source.gameSupplement = normalizeSteamApp(
      {
        steam_appid: 3240220,
        name: "Grand Theft Auto V Enhanced",
        type: "game",
        platforms: { windows: true, mac: false, linux: true },
        pc_requirements: {
          minimum:
            "<p>OS: Windows 11</p><p>Storage: 105 GB available space</p>",
        },
        mac_requirements: { minimum: "<p>OS: macOS 14</p>" },
        linux_requirements: { minimum: "<p>OS: Windows 11</p>" },
      },
      { provider: "STEAM", entity: "app", id: "3240220" },
      source.generatedAt,
      "US",
    );
    const document = initialEditorialDocument(source);
    const [row] = editorialRequirements(document);
    expect([row]).toMatchObject([
      {
        platform: "WINDOWS",
        tier: "MINIMUM",
        storageMb: 107520,
        source: "Steam Store · app 3240220 · Grand Theft Auto V Enhanced",
      },
    ]);
    document.edits.changes.requirements = [
      {
        ...row!,
        source: "Steam Store · app 271590 · Grand Theft Auto V Legacy",
      },
    ];
    expect(editorialRequirements(document)).toEqual([]);
    document.edits.changes.requirements = [
      { ...row!, source: "Steam Store", rawText: "Legacy requirements" },
    ];
    expect(editorialRequirements(document)).toEqual([]);
    document.edits.changes.requirements = [{ ...row!, source: "Steam Store" }];
    expect(editorialRequirements(document)).toEqual([row]);
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "initializes %s without pretending recommendations are accepted",
    (type) => {
      const candidateHandoff = handoff(type);
      if (candidateHandoff.candidate.title.type === "GAME")
        candidateHandoff.candidate.title.metadata.gameType = "MAIN_GAME";
      const document = initialEditorialDocument(candidateHandoff);
      expect(document.source.title.type).toBe(type);
      expect(document.edits.canonical.title).toBeTruthy();
      expect(document.edits.selectedMedia).toEqual([]);
      expect(document.edits.selectedVideos).toEqual([]);
      expect(document.edits.completedSteps).toEqual([]);
      expect(EDITORIAL_STEPS).toHaveLength(7);
    },
  );
  it("keeps provider evidence immutable while corrections survive navigation/save parsing", () => {
    const document = initialEditorialDocument(handoff()),
      original = structuredClone(document.source);
    const edits = {
      ...document.edits,
      canonical: { title: "", slug: "" },
      changes: {
        title: {
          overview: editorialField(
            "Edited overview",
            document.source.title.mappings[0]!,
          ),
        },
      },
      visitedSteps: [1, 2, 3, 4, 5, 6, 7],
      completedSteps: [1, 2],
    };
    const accepted = validateEditorialEdits(document, edits),
      materialized = materializeEditorial({ ...document, edits: accepted });
    expect(materialized.title.overview).toMatchObject({
      value: "Edited overview",
    });
    expect(document.source).toEqual(original);
    expect(
      reviewEditorialDocument({ ...document, edits: accepted }, clear).errors,
    ).toContainEqual({
      code: "CANONICAL_TITLE_REQUIRED",
      path: "canonical.title",
    });
  });
  it("keeps absent optional data as warnings rather than required trailers/certifications", () => {
    const document = initialEditorialDocument(handoff());
    document.edits.changes.title = {
      isAnime: editorialField(false, document.source.title.mappings[0]!),
    };
    const review = reviewEditorialDocument(document, clear);
    expect(review.errors).toEqual([]);
    expect(review.ready).toBe(true);
    expect(review.missing.length).toBeGreaterThan(0);
  });
  it("rejects unsafe structure and title-inappropriate edits but allows cleared optional fields", () => {
    const document = initialEditorialDocument(handoff());
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        password: "private",
      }),
    ).toThrow();
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        changes: { gameMetadata: { releaseStatus: "RELEASED" } },
      }),
    ).toThrow();
    expect(
      validateEditorialEdits(document, {
        ...document.edits,
        changes: { title: { overview: missing } },
      }).changes.title?.overview,
    ).toEqual(missing);
  });
  it("requires fresh, explicit possible-match resolution and never permits exact or truncated bypass", () => {
    const document = initialEditorialDocument(handoff());
    document.edits.changes.title = {
      isAnime: editorialField(false, document.source.title.mappings[0]!),
    };
    const matches: DuplicateCheckResult = {
      ...clear,
      possible: [
        {
          titleId: "existing",
          title: "Similar title",
          type: "MOVIE",
          publicationStatus: "HIDDEN",
          deleted: false,
          evidence: [{ kind: "TITLE_NAME", value: "title" }],
        },
      ],
    };
    expect(reviewEditorialDocument(document, matches).ready).toBe(false);
    document.edits.duplicateResolution = {
      fingerprint: duplicateFingerprint(matches),
      reason: "Different release and original-language identity.",
    };
    expect(reviewEditorialDocument(document, matches).ready).toBe(true);
    expect(
      reviewEditorialDocument(document, { ...matches, truncated: true }).ready,
    ).toBe(false);
    expect(
      reviewEditorialDocument(document, { ...clear, exact: matches.possible })
        .ready,
    ).toBe(false);
    matches.possible[0]!.publicationStatus = "PUBLISHED";
    expect(reviewEditorialDocument(document, matches).ready).toBe(false);
  });
  it("preserves year precision and never manufactures day/month values", () => {
    const document = initialEditorialDocument(handoff());
    document.edits.changes.title = {
      primaryReleaseDate: editorialField(
        { precision: "YEAR", year: 1995 },
        document.source.title.mappings[0]!,
      ),
    };
    expect(
      materializeEditorial(document).title.primaryReleaseDate,
    ).toMatchObject({ value: { precision: "YEAR", year: 1995 } });
  });
  it("allows an eligible alternative, replaces one owner/purpose slot and rejects unknown references", () => {
    const draft = handoff(),
      provenance = draft.candidate.title.mappings[0]!;
    const image = (id: string): MediaCandidate => ({
      owner: { kind: "TITLE", identity: draft.candidate.title.identity },
      purpose: "POSTER",
      sourceType: "POSTER",
      providerAssetId: `/${id}.jpg`,
      sourceUrl: `https://image.tmdb.org/t/p/original/${id}.jpg`,
      width: 800,
      height: 1200,
      languageCode: "en",
      provenance,
    });
    draft.candidate.title.media = editorialField(
      [image("a"), image("b")],
      provenance,
    );
    draft.candidate.recommendations = recommendCatalogueMedia(draft.candidate);
    const document = initialEditorialDocument(draft),
      options = editorialMediaOptions(document.source).filter(
        (option) => option.purpose === "POSTER" && option.eligible,
      );
    expect(options.length).toBe(2);
    const first = options[0]!,
      alternative = options[1]!;
    document.edits.selectedMedia = selectEditorialMedia([], first, options);
    document.edits.selectedMedia = selectEditorialMedia(
      document.edits.selectedMedia,
      alternative,
      options,
    );
    expect(document.edits.selectedMedia).toEqual([
      { key: alternative.key, purpose: "POSTER" },
    ]);
    expect(validateEditorialEdits(document, document.edits)).toBeTruthy();
    const submission = acceptedEditorialSubmission(document);
    expect(submission.candidate.title.media).toMatchObject({
      value: [alternative.image],
    });
    expect(submission.candidate).not.toHaveProperty("recommendations");
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        selectedMedia: [{ key: "forged", purpose: "POSTER" }],
      }),
    ).toThrow();
    document.edits.changes.title = {
      isAnime: editorialField(false, provenance),
    };
    expect(reviewEditorialDocument(document, clear).ready).toBe(true);
  });

  it("excludes unwanted series seasons from materialization, poster selection, and submission while preserving original season numbers", () => {
    const document = initialEditorialDocument(handoff("SERIES"));
    const provenance = document.source.title.mappings[0]!;
    const season0 = {
      identity: {
        provider: "TMDB" as const,
        entity: "season" as const,
        id: "100",
      },
      seriesIdentity: document.source.title.identity,
      seasonNumber: 0,
      name: "Specials",
      overview: missing,
      airDate: missing,
      episodeCount: editorialField(4, provenance),
      averageEpisodeRuntime: missing,
      media: editorialField(
        [
          {
            provenance,
            owner: {
              kind: "SEASON" as const,
              identity: {
                provider: "TMDB" as const,
                entity: "season" as const,
                id: "100",
              },
            },
            purpose: "POSTER" as const,
            sourceType: "POSTER" as const,
            providerAssetId: "100",
            sourceUrl: "https://image.tmdb.org/t/p/original/s0.jpg",
            width: 500,
            height: 750,
            aspectRatio: 0.67,
            languageCode: null,
            rankHint: null,
          },
        ],
        provenance,
      ),
      provenance,
    };
    const season1 = {
      ...season0,
      identity: {
        provider: "TMDB" as const,
        entity: "season" as const,
        id: "101",
      },
      seasonNumber: 1,
      name: "Season 1",
      media: editorialField(
        [
          {
            ...values(season0.media)[0]!,
            owner: {
              kind: "SEASON" as const,
              identity: {
                provider: "TMDB" as const,
                entity: "season" as const,
                id: "101",
              },
            },
            providerAssetId: "101",
            sourceUrl: "https://image.tmdb.org/t/p/original/s1.jpg",
          },
        ],
        provenance,
      ),
    };
    const season2 = {
      ...season0,
      identity: {
        provider: "TMDB" as const,
        entity: "season" as const,
        id: "102",
      },
      seasonNumber: 2,
      name: "Season 2",
      media: editorialField(
        [
          {
            ...values(season0.media)[0]!,
            owner: {
              kind: "SEASON" as const,
              identity: {
                provider: "TMDB" as const,
                entity: "season" as const,
                id: "102",
              },
            },
            providerAssetId: "102",
            sourceUrl: "https://image.tmdb.org/t/p/original/s2.jpg",
          },
        ],
        provenance,
      ),
    };
    document.source.seasons = editorialField(
      [season0, season1, season2],
      provenance,
    );

    const excludedEdits = validateEditorialEdits(document, {
      ...document.edits,
      excludedSeasons: [season0.identity],
    });
    const materialized = materializeEditorial({
      ...document,
      edits: excludedEdits,
    });
    expect(values(materialized.seasons).map((s) => s.seasonNumber)).toEqual([
      1, 2,
    ]);
    expect(
      editorialMediaOptions(document.source, new Set(["TMDB:season:100"])).some(
        (option) => option.image.owner.identity.id === "100",
      ),
    ).toBe(false);

    // Reject unknown season identities and non-SERIES exclusions
    expect(() =>
      validateEditorialEdits(document, {
        ...document.edits,
        excludedSeasons: [{ provider: "TMDB", entity: "season", id: "999" }],
      }),
    ).toThrow();
    const movieDoc = initialEditorialDocument(handoff("MOVIE"));
    expect(() =>
      validateEditorialEdits(movieDoc, {
        ...movieDoc.edits,
        excludedSeasons: [season0.identity],
      }),
    ).toThrow();
  });
});
