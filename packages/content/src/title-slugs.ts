import { z } from "zod";
import type { CandidateField } from "@townhawll/integrations/contracts";
import type { ReleaseDate } from "@townhawll/integrations/normalization";

export const TITLE_SLUG_MAX_LENGTH = 200;
const asciiLetters: Readonly<Record<string, string>> = {
  ß: "ss",
  ẞ: "ss",
  æ: "ae",
  Æ: "ae",
  œ: "oe",
  Œ: "oe",
  ø: "o",
  Ø: "o",
  ł: "l",
  Ł: "l",
  đ: "d",
  Đ: "d",
  ð: "d",
  Ð: "d",
  þ: "th",
  Þ: "th",
  ħ: "h",
  Ħ: "h",
  ı: "i",
  ſ: "s",
};
/** Catalogue title policy only; do not use for usernames, taxonomy or duplicate matching. */
export function normalizeTitleSlugName(title: string): string {
  return title
    .replace(
      /[ßẞæÆœŒøØłŁđĐðÐþÞħĦıſ]/gu,
      (letter) => asciiLetters[letter] ?? letter,
    )
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’‘ʼ＇]/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
/** Extract only a supplied calendar year; never use current time, Steam or a platform-port date. */
export function originalReleaseYear(
  release: CandidateField<ReleaseDate>,
): number | null {
  if (release.state !== "known") return null;
  const year =
    release.value.precision === "DAY"
      ? Number(release.value.date.slice(0, 4))
      : release.value.year;
  return Number.isInteger(year) && year >= 1 && year <= 9999 ? year : null;
}
export const titleSlugSchema = z
  .string()
  .min(1)
  .max(TITLE_SLUG_MAX_LENGTH)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{4})$/)
  .refine((slug) => Number(slug.slice(-4)) >= 1, "A release year is required.");

/** Unreserved preview until canonical creation. Collision IDs must be TownHawll-generated. */
export function titleSlug(
  title: string,
  year: number | null,
  disambiguator?: string,
): string | null {
  if (year === null || !Number.isInteger(year) || year < 1 || year > 9999)
    return null;
  const name = normalizeTitleSlugName(title);
  if (!name) return null;
  if (
    disambiguator !== undefined &&
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(disambiguator)
  )
    return null;
  const suffix = `${disambiguator ? `-${disambiguator}` : ""}-${String(year).padStart(4, "0")}`;
  const budget = TITLE_SLUG_MAX_LENGTH - suffix.length;
  if (budget < 1) return null;
  const base = name.slice(0, budget).replace(/-+$/g, "");
  return base ? `${base}${suffix}` : null;
}

export function titlePath(
  type: "GAME" | "MOVIE" | "SERIES",
  slug: string,
): string {
  // Read existing stored slugs as well as the new convention; never regenerate a public URL.
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
    slug.length > TITLE_SLUG_MAX_LENGTH
  )
    throw new Error("Invalid catalogue slug.");
  const prefix = { GAME: "games", MOVIE: "movies", SERIES: "series" } as const;
  return `/${prefix[type]}/${slug}`;
}
