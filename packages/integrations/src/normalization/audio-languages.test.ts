import { describe, expect, it } from "vitest";
import {
  audioLanguageCode,
  gameAudioLanguages,
  normalizeAudioLanguages,
} from "./audio-languages.ts";

describe("audio language selection", () => {
  it("matches names and codes, removes duplicates and preserves regional precision", () => {
    expect(
      normalizeAudioLanguages([
        "English",
        "EN",
        "eng",
        "Hindi",
        "Oriya",
        "Tagalog",
        "Portuguese (Brazil)",
        "pt_BR",
      ]),
    ).toEqual(["en", "hi", "or", "fil", "pt-BR"]);
    expect(audioLanguageCode("Chinese")).toBeNull();
    expect(audioLanguageCode("Chinese (Simplified)")).toBeNull();
    expect(audioLanguageCode("zh")).toBe("zh");
    expect(audioLanguageCode("Mandarin")).toBe("cmn");
    expect(audioLanguageCode("Cantonese")).toBe("yue");
  });
  it("retains valid codes beyond common choices without converting unknown or silent into audio", () => {
    expect(
      normalizeAudioLanguages([
        "sw",
        "zh-Hant",
        "",
        "xx",
        "und",
        "zxx",
        "Silent",
        "not a language",
      ]),
    ).toEqual(["sw", "zh-Hant"]);
  });
  it("takes explicit game audio only, preferring locale and never guessing original audio", () => {
    const entry = (name: string, support: string, locale?: string) => ({
      language: { name, locale },
      language_support_type: { name: support },
    });
    expect(
      gameAudioLanguages([
        entry("English", "Audio"),
        entry("English", " full audio "),
        entry("Hindi", "Subtitles"),
        entry("French", "Interface"),
        entry("German", "Supported"),
        entry("Tamil", "Voice Acting"),
        entry("Portuguese (Brazil)", "Voice", "pt_BR"),
        entry("Swahili", "Audio", "sw"),
        entry("Chinese (Simplified)", "Audio"),
        entry("Silent", "Audio"),
        {},
      ]),
    ).toEqual(["en", "ta", "pt-BR", "sw"]);
    expect(gameAudioLanguages([])).toEqual([]);
  });
});
