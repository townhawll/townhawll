import { describe, expect, it } from "vitest";
import {
  COUNTRY_OPTIONS,
  countryName,
  selectableCountryCode,
} from "./countries.ts";

describe("country names and choices", () => {
  it("shows full names and keeps codes as stable option values", () => {
    expect(countryName("IN")).toBe("India");
    expect(countryName("us")).toBe("United States");
    expect(countryName("UK")).toBe("United Kingdom");
    expect(countryName("JP")).toBe("Japan");
    expect(countryName("SU")).toBe("Soviet Union");
    expect(countryName("YU")).toBe("Yugoslavia");
    expect(COUNTRY_OPTIONS).toHaveLength(250);
    expect(new Set(COUNTRY_OPTIONS.map((country) => country.code)).size).toBe(
      250,
    );
    expect(
      COUNTRY_OPTIONS.every(
        (country) =>
          country.name !== "Unknown country" && country.name !== country.code,
      ),
    ).toBe(true);
    expect(COUNTRY_OPTIONS.find((country) => country.code === "IN")).toEqual({
      code: "IN",
      name: "India",
    });
  });
  it("normalizes selectable codes and never displays invalid codes verbatim", () => {
    expect(selectableCountryCode(" in ")).toBe("IN");
    expect(selectableCountryCode("uk")).toBe("GB");
    for (const value of [
      "",
      "XX",
      "ZZ",
      "EU",
      "UN",
      "US,IN",
      "India",
      "<script>",
    ])
      expect(selectableCountryCode(value)).toBeNull();
    expect(countryName("ZZ")).toBe("Unknown country");
    expect(countryName("invalid")).toBe("Unknown country");
  });
});
