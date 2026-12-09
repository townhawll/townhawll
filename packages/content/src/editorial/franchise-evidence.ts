import type { EditorialDocument } from "./contracts.ts";

export function franchiseNameKey(name: string) {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function franchiseEvidence(source: EditorialDocument["source"]) {
  const keywords =
    source.keywords.state === "known" ? source.keywords.value : [];
  return {
    namedContinuities: keywords
      .flatMap((keyword) => {
        if (keyword.identity.provider !== "TMDB") return [];
        const name = keyword.name
          .trimEnd()
          .replace(/\([\p{L}\p{N}]{2,10}\)$/u, "")
          .trim();
        const suffix = "cinematic universe";
        if (!name.toLowerCase().endsWith(suffix)) return [];
        const beforeSuffix = name.slice(0, -suffix.length);
        const prefix = beforeSuffix.trimEnd();
        if (
          !prefix ||
          prefix === beforeSuffix ||
          /[\r\n\u2028\u2029]/u.test(prefix)
        )
          return [];
        if (
          ["shared", "fictional", "connected"].includes(
            franchiseNameKey(prefix),
          )
        )
          return [];
        return [
          {
            name: name.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase()),
            keyword,
          },
        ];
      })
      .slice(0, 4),
    gameAdaptation:
      source.title.type !== "GAME" &&
      keywords.some(
        (keyword) =>
          keyword.identity.provider === "TMDB" &&
          /^based on (?:a )?video games?$/u.test(
            franchiseNameKey(keyword.name),
          ),
      ),
  };
}
