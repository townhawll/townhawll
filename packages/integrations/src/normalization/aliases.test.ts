import { describe, expect, it } from "vitest";
import { aliasCandidateSchema, type Provenance } from "../contracts.ts";
import { selectEnglishAliases } from "./aliases.ts";

const provenance: Provenance = {
  identity: { provider: "TMDB", entity: "movie", id: "1" },
  fetchedAt: "2026-11-14T00:00:00.000Z",
  sourceUpdatedAt: null,
  sourceUrl: null,
};
function alias(
  name: string,
  languageCode: string | null = null,
  sourceType: string | null = null,
  countryCode: string | null = null,
) {
  return {
    name,
    normalizedKey: name,
    languageCode,
    sourceType,
    countryCode,
    provenance,
  };
}
describe("English provider alias selection", () => {
  it("keeps explicit English and neutral abbreviations independently of the canonical language", () => {
    const input = [
      alias("English working name", "eng"),
      alias("English release name", null, "English title"),
      alias("GTA V", null, "Acronym"),
      alias("British variant", "en-GB"),
      alias("Le Grand Vol", "fr"),
      alias("Original Japanese title", "ja"),
      alias("Unknown regional title", null, null, "US"),
      alias("Romanized name", null, "English romanized title"),
    ];
    const result = selectEnglishAliases(input, ["原題"]);
    expect(result.map((value) => value.name)).toEqual([
      "English working name",
      "English release name",
      "GTA V",
      "British variant",
    ]);
    expect(result.map((value) => value.languageCode)).toEqual([
      "en",
      null,
      null,
      "en-GB",
    ]);
    expect(
      result.every((value) => aliasCandidateSchema.safeParse(value).success),
    ).toBe(true);
  });
  it.each([
    ["Grand Theft Auto V", "Grand Theft Auto 5", "Alternative spelling"],
    ["Red Dead Redemption 2", "Red Dead Redemption II", "Stylized title"],
    ["Destiny 2", "Destiny Guardians", "Working title"],
    ["The Witcher 3: Wild Hunt", "Witcher III", "Alternative title"],
    ["Call of Duty: Modern Warfare", "Call Of Duty 2019", "Alternative title"],
  ])(
    "retains a purpose-labeled game variant of %s without inventing a language",
    (canonical, name, type) => {
      expect(
        selectEnglishAliases([alias(name, null, type)], [canonical], {
          gameNameVariants: true,
        }),
      ).toMatchObject([
        { name, languageCode: null, sourceType: type, provenance },
      ]);
      expect(
        selectEnglishAliases([alias(name, null, type)], [canonical]),
      ).toEqual([]);
    },
  );
  it("rejects non-English labels, unrelated names, non-Latin scripts and executable noise", () => {
    const result = selectEnglishAliases(
      [
        alias("Destiny: Guardians", null, "Alternative spelling"),
        alias("Destiny: Gardiens", null, "French title"),
        alias("Destiny: Gardiens", "fr", "Alternative title"),
        alias("Destiny: Gardiens", "fr", "English title"),
        alias("命运2", null, "Alternative title"),
        alias("Вещерът 3: Дивият лов", null, "Alternative title"),
        alias("Some unrelated name", null, "Alternative title"),
        alias("Destiny: International", null, "International title"),
        alias("Destiny Romanized", null, "Romanized title"),
        alias("destiny2launcher.exe", null, "English title"),
        alias("bin\\destiny2.exe", "en"),
        alias("https://example.test/Destiny", "en"),
      ],
      ["Destiny 2"],
      { gameNameVariants: true },
    );
    expect(result.map((value) => value.name)).toEqual(["Destiny: Guardians"]);
  });
  it("does not use country, Latin script or stop words as English evidence", () => {
    expect(
      selectEnglishAliases(
        [
          alias("Unknown Latin name", null, null, "GB"),
          alias("Gardiens", null, "Working title"),
        ],
        ["Destiny 2"],
        { gameNameVariants: true },
      ),
    ).toEqual([]);
    expect(
      selectEnglishAliases(
        [alias("The Other", null, "Working title")],
        ["The Game"],
        { gameNameVariants: true },
      ),
    ).toEqual([]);
  });
  it("deduplicates canonical titles and punctuation variants after filtering, preserving retained provenance", () => {
    const input = [
      alias("The Game", "en"),
      alias("  New   Name™ ", "en", null, "US"),
      alias("New Name", "en", null, "GB"),
      alias("New Name", "fr", null, "FR"),
    ];
    const before = structuredClone(input);
    const result = selectEnglishAliases(input, ["The Game"]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      normalizedKey: "new name",
      languageCode: "en",
      countryCode: null,
      provenance,
    });
    expect(
      result[0]?.sourceVariants?.map((value) => value.countryCode),
    ).toEqual(["US", "GB"]);
    expect(input).toEqual(before);
    expect(selectEnglishAliases(input, ["The Game"])).toEqual(result);
  });
  it("caps unique useful aliases at 30 without counting rejected entries or duplicates", () => {
    const input = [
      alias("launcher.exe", "en"),
      alias("A", "en"),
      ...Array.from({ length: 40 }, (_, i) => alias(`Variant ${i}`, "en")),
    ];
    const result = selectEnglishAliases([input[2]!, ...input], []);
    expect(result).toHaveLength(30);
    expect(result[0]?.name).toBe("Variant 0");
    expect(result[29]?.name).toBe("Variant 29");
  });
});
