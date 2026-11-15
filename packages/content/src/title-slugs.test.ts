import { describe, it, expect } from "vitest";
import {
  normalizeTitleSlugName,
  originalReleaseYear,
  titleSlug,
  titleSlugSchema,
  titlePath,
} from "./title-slugs.ts";
import {
  initialEditorialDocument,
  synchronizeEditorialSlug,
  validateEditorialEdits,
  acceptedEditorialSubmission,
  editorialField,
  missing,
} from "./editorial/document.ts";
import { handoff } from "./editorial/fixtures.ts";
import {
  validateImportSubmission,
  validateReviewCandidate,
} from "./validation.ts";

describe("canonical catalogue title slugs", () => {
  it.each([
    ["The Queen's Gambit", 2020, "the-queens-gambit-2020"],
    ["The Queen’s Gambit", 2020, "the-queens-gambit-2020"],
    ["Schindler’s List", 1993, "schindlers-list-1993"],
    ["Rock 'n' Roll", 2000, "rock-n-roll-2000"],
    ["Léon: The Professional", 1994, "leon-the-professional-1994"],
    ["Amélie", 2001, "amelie-2001"],
    ["Ame\u0301lie", 2001, "amelie-2001"],
    ["Straße / Łódź / Œuvre", 2000, "strasse-lodz-oeuvre-2000"],
    ["Rocky III", 1982, "rocky-iii-1982"],
    ["Final Fantasy VII Remake", 2020, "final-fantasy-vii-remake-2020"],
    ["Red Dead Redemption 2", 2018, "red-dead-redemption-2-2018"],
    ["  God   of War -- ", 2018, "god-of-war-2018"],
    ["Spider-Man: No Way Home", 2021, "spider-man-no-way-home-2021"],
    ["1984", 1984, "1984-1984"],
  ])("normalizes %s with its supplied year", (title, year, expected) =>
    expect(titleSlug(title, year)).toBe(expected),
  );
  it("does not manufacture words, years or valid slugs from unusable inputs", () => {
    expect(normalizeTitleSlugName("東京物語")).toBe("");
    for (const title of ["", "  ", "---", "💜", "東京物語"])
      expect(titleSlug(title, 2020)).toBeNull();
    for (const year of [null, 0, -1, 10000, 2020.1, NaN])
      expect(titleSlug("Example", year)).toBeNull();
    expect(titleSlugSchema.safeParse("example-0000").success).toBe(false);
    expect(titleSlugSchema.safeParse("example").success).toBe(false);
  });
  it("keeps the complete year and stable disambiguator within 200 characters", () => {
    const slug = titleSlug("Very long title ".repeat(50), 2020, "canonical123");
    expect(slug?.length).toBeLessThanOrEqual(200);
    expect(slug).toMatch(/-canonical123-2020$/);
    expect(slug).not.toContain("--");
    expect(titleSlug("Duplicate", 2020, "canonical123")).toBe(
      titleSlug("Duplicate", 2020, "canonical123"),
    );
    expect(titleSlug("Duplicate", 2020, "canonical123")).not.toBe(
      titleSlug("Duplicate", 2020, "canonical456"),
    );
  });
  it("extracts the year without pretending a partial date has a calendar day", () => {
    const source = handoff().candidate.title.mappings[0]!;
    for (const value of [
      { precision: "DAY" as const, date: "2018-12-31" },
      { precision: "YEAR" as const, year: 2018 },
      { precision: "MONTH" as const, year: 2018, month: 1 },
      { precision: "QUARTER" as const, year: 2018, quarter: 4 },
    ])
      expect(originalReleaseYear(editorialField(value, source))).toBe(2018);
    expect(originalReleaseYear(missing)).toBeNull();
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "generates %s draft previews from reviewed fields and ignores manual slug overrides",
    (type) => {
      const document = initialEditorialDocument(handoff(type)),
        source = document.source.title.mappings[0]!;
      document.edits.canonical = {
        title: "The Queen’s Gambit",
        slug: "manual-override",
      };
      document.edits.changes.title = {
        primaryReleaseDate: editorialField(
          { precision: "YEAR", year: 2020 },
          source,
        ),
      };
      const edits = synchronizeEditorialSlug(document);
      expect(edits.canonical.slug).toBe("the-queens-gambit-2020");
      expect(
        validateEditorialEdits(document, document.edits).canonical.slug,
      ).toBe(edits.canonical.slug);
      expect(acceptedEditorialSubmission(document).canonical.slug).toBe(
        edits.canonical.slug,
      );
      expect(
        validateImportSubmission(acceptedEditorialSubmission(document)).valid,
      ).toBe(true);
    },
  );
  it("allows saving an unknown-year working draft but blocks accepted content", () => {
    const document = initialEditorialDocument(handoff());
    document.edits.changes.title = { primaryReleaseDate: missing };
    expect(
      validateEditorialEdits(document, document.edits).canonical.slug,
    ).toBe("");
    expect(
      validateReviewCandidate({ candidate: document.source }).errors,
    ).toEqual([]);
    const submission = acceptedEditorialSubmission(document);
    expect(validateImportSubmission(submission).errors).toContainEqual({
      code: "SLUG_RELEASE_YEAR_REQUIRED",
      path: "candidate.title.primaryReleaseDate",
    });
  });
  it("rejects yearless, incorrect-year and manually unrelated slugs at final acceptance", () => {
    const submission = acceptedEditorialSubmission(
      initialEditorialDocument(handoff()),
    );
    for (const slug of [
      "yearless",
      "wrong-title-2020",
      submission.canonical.slug.replace(/2020$/, "2021"),
    ])
      expect(
        validateImportSubmission({
          ...submission,
          canonical: { ...submission.canonical, slug },
        }).valid,
      ).toBe(false);
  });
  it("builds type-specific URLs from stored slugs, preserving existing legacy URLs", () => {
    expect(titlePath("GAME", "god-of-war-2018")).toBe("/games/god-of-war-2018");
    expect(titlePath("MOVIE", "dune-2021")).toBe("/movies/dune-2021");
    expect(titlePath("SERIES", "breaking-bad-2008")).toBe(
      "/series/breaking-bad-2008",
    );
    expect(titlePath("MOVIE", "legacy-title")).toBe("/movies/legacy-title");
    expect(() => titlePath("GAME", "../login")).toThrow();
  });
});
