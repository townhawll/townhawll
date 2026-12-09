import type { z } from "zod";

import { aliasCandidateSchema } from "../contracts.ts";
import {
  comparisonKey,
  normalizeCountryCode,
  normalizeLanguageCode,
  normalizeName,
} from "./text.ts";

type Alias = z.infer<typeof aliasCandidateSchema>;
type Variant = NonNullable<Alias["sourceVariants"]>[number];

function explicitlyEnglish(alias: Alias): boolean {
  // An explicit non-English/invalid code wins over a purpose label or script.
  if (alias.languageCode?.trim()) {
    const language = normalizeLanguageCode(alias.languageCode);
    return language === "en" || !!language?.startsWith("en-");
  }
  const type = alias.sourceType?.trim() ?? "";
  if (/romaniz|romanisation|transliterat/i.test(type)) return false;
  if (/\benglish\b/i.test(type)) return true;
  return (
    /^(acronym|abbreviation|abbreviated title)$/i.test(type) &&
    /^[A-Za-z0-9 .&'-]{2,20}$/.test(alias.name.trim())
  );
}

/** Provider suggestions use English aliases; country and Latin script alone are insufficient. */
export function selectEnglishAliases(
  aliases: readonly Alias[],
  canonicalNames: readonly string[],
  options: { gameNameVariants?: boolean } = {},
): Alias[] {
  const meaningfulWords = (name: string) =>
    comparisonKey(name)
      .split(" ")
      .filter(
        (word) =>
          word.length > 2 &&
          !/^(the|and|for|with|from|iii|vii|viii|xiii)$/.test(word),
      );
  const canonicalWords = new Set(canonicalNames.flatMap(meaningfulWords));
  const eligible = aliases.filter((alias) => {
    if (normalizeName(alias.name).length < 2) return false;
    if (explicitlyEnglish(alias)) return true;
    if (!options.gameNameVariants || alias.languageCode?.trim()) return false;
    if (
      !/^(alternative title|alternative spelling|stylized title|working title)$/i.test(
        alias.sourceType?.trim() ?? "",
      )
    )
      return false;
    if (!/^[\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}™®©]+$/u.test(alias.name))
      return false;
    return meaningfulWords(alias.name).some((word) => canonicalWords.has(word));
  });
  // Filter before merging so rejected language variants cannot contaminate retained metadata.
  // Purpose-based game variants keep languageCode null; this is not verified English audio/text.
  return normalizeAliases(eligible, canonicalNames).slice(0, 30);
}

function useful(name: string, sourceType: string | null | undefined): boolean {
  name = name.normalize("NFKC");
  const key = comparisonKey(name);
  if (
    !key ||
    /^(?:n a|na|null|none|unknown|tba|tbc|tbd|untitled|placeholder)$/i.test(key)
  )
    return false;
  if (
    /[\p{Cc}]/u.test(name) ||
    /^(?:https?:\/\/|www\.|[a-z]:[\\/]|\.{1,2}[\\/])/i.test(name)
  )
    return false;
  if (/\.(?:exe|app|bat|cmd|bin|dll|lnk|sh|msi|apk)(?:$|[\s"'\\/])/i.test(name))
    return false;
  if (
    /^[a-f\d]{32,64}$/i.test(name) ||
    /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(name)
  )
    return false;
  return !/\b(?:executable|file\s*name|internal\s*id|package\s*name)\b/i.test(
    sourceType ?? "",
  );
}
function variant(alias: Alias): Variant {
  return {
    name: alias.name,
    languageCode: alias.languageCode,
    countryCode: alias.countryCode ?? null,
    sourceType: alias.sourceType ?? null,
  };
}
export function normalizeAliases(
  aliases: readonly Alias[],
  canonicalNames: readonly string[],
): Alias[] {
  const excluded = new Set(canonicalNames.map(comparisonKey));
  const results = new Map<string, Alias>();
  for (const alias of aliases) {
    const name = normalizeName(alias.name);
    const normalizedKey = comparisonKey(name);
    if (excluded.has(normalizedKey) || !useful(name, alias.sourceType))
      continue;
    const current: Alias = {
      ...alias,
      name,
      normalizedKey,
      languageCode: normalizeLanguageCode(alias.languageCode),
      countryCode: normalizeCountryCode(alias.countryCode),
    };
    const previous = results.get(normalizedKey);
    if (!previous) {
      results.set(normalizedKey, current);
      continue;
    }
    const variants = [
      ...new Map(
        [
          ...(previous.sourceVariants ?? [variant(previous)]),
          ...(current.sourceVariants ?? [variant(current)]),
        ].map((value) => [JSON.stringify(value), value]),
      ).values(),
    ];
    const languages = [
      ...new Set(variants.flatMap((value) => value.languageCode ?? [])),
    ];
    const countries = [
      ...new Set(variants.flatMap((value) => value.countryCode ?? [])),
    ];
    results.set(normalizedKey, {
      ...previous,
      languageCode: languages.length === 1 ? (languages[0] ?? null) : null,
      countryCode: countries.length === 1 ? (countries[0] ?? null) : null,
      ...(variants.length > 1 ? { sourceVariants: variants } : {}),
    });
  }
  return [...results.values()];
}
