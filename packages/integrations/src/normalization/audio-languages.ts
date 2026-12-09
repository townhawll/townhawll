import { normalizeLanguageCode } from "./text.ts";

/** Editorial choices, not an exhaustive provider allowlist. Never guess a Chinese dialect. */
export const AUDIO_LANGUAGES = [
  ["sq", "Albanian"],
  ["ar", "Arabic"],
  ["as", "Assamese"],
  ["bn", "Bengali"],
  ["yue", "Cantonese"],
  ["zh", "Chinese (unspecified)"],
  ["da", "Danish"],
  ["nl", "Dutch"],
  ["en", "English"],
  ["fil", "Filipino"],
  ["fi", "Finnish"],
  ["nl-BE", "Flemish"],
  ["fr", "French"],
  ["de", "German"],
  ["el", "Greek"],
  ["gu", "Gujarati"],
  ["he", "Hebrew"],
  ["hi", "Hindi"],
  ["hu", "Hungarian"],
  ["is", "Icelandic"],
  ["id", "Indonesian"],
  ["ga", "Irish"],
  ["it", "Italian"],
  ["ja", "Japanese"],
  ["kn", "Kannada"],
  ["ko", "Korean"],
  ["ms", "Malay"],
  ["ml", "Malayalam"],
  ["cmn", "Mandarin"],
  ["mr", "Marathi"],
  ["no", "Norwegian"],
  ["or", "Odia"],
  ["fa", "Persian"],
  ["pl", "Polish"],
  ["pt", "Portuguese"],
  ["pa", "Punjabi"],
  ["ru", "Russian"],
  ["es", "Spanish"],
  ["sv", "Swedish"],
  ["nan-TW", "Taiwanese"],
  ["ta", "Tamil"],
  ["te", "Telugu"],
  ["th", "Thai"],
  ["tr", "Turkish"],
  ["uk", "Ukrainian"],
].map(([code, name]) => ({ code: code!, name: name! }));

const aliases = new Map([
  ["english (us)", "en"],
  ["english (uk)", "en"],
  ["brazilian portuguese", "pt-BR"],
  ["portuguese (brazil)", "pt-BR"],
  ["spanish (spain)", "es-ES"],
  ["spanish (latin america)", "es-419"],
  ["tagalog", "fil"],
  ["tl", "fil"],
  ["oriya", "or"],
]);

/** Accept exact names/aliases or well-formed codes, retaining regional precision. */
export function audioLanguageCode(value: string): string | null {
  const key = value.trim().toLowerCase();
  return (
    aliases.get(key) ??
    AUDIO_LANGUAGES.find((entry) => entry.name.toLowerCase() === key)?.code ??
    normalizeLanguageCode(value)
  );
}

export function audioLanguageLabel(code: string): string {
  return AUDIO_LANGUAGES.find((entry) => entry.code === code)?.name ?? code;
}

export function normalizeAudioLanguages(values: readonly string[]): string[] {
  return [
    ...new Set(values.flatMap((value) => audioLanguageCode(value) ?? [])),
  ];
}

/** Audio only. No inference from interface, subtitle or generic localization support. */
export function gameAudioLanguages(
  supports: readonly {
    language?:
      | { name?: string | null | undefined; locale?: string | null | undefined }
      | null
      | undefined;
    language_support_type?:
      { name?: string | null | undefined } | null | undefined;
  }[],
): string[] {
  return normalizeAudioLanguages(
    supports.flatMap((entry) => {
      if (
        !/^(audio|full audio|voice|voice acting)$/i.test(
          entry.language_support_type?.name?.trim() ?? "",
        )
      )
        return [];
      const language = entry.language;
      const code =
        (language?.locale && normalizeLanguageCode(language.locale)) ||
        (language?.name && audioLanguageCode(language.name));
      return code ? [code] : [];
    }),
  );
}
