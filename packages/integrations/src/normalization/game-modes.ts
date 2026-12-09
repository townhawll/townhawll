import type { TitleCandidate } from "../contracts.ts";

type Game = Extract<TitleCandidate, { type: "GAME" }>;

/** A provider mode tag alone does not establish edition-wide support. */
export function supportedProviderGameModes(
  modes: Game["metadata"]["modes"],
  overview: Game["overview"],
): Game["metadata"]["modes"] {
  if (modes.state !== "known") return modes;
  const description = overview.state === "known" ? overview.value : "";
  const statements = description
    .split(/[.!?\n]+/u)
    .filter(
      (line) => !/\b(?:not|never|without|no longer|unlike)\b/iu.test(line),
    );
  const value = modes.value.filter((mode) => {
    if (mode === "SPLIT_SCREEN")
      return statements.some((line) =>
        /\b(?:supports?|offers?|includes?|features?|play in|play with)\s+(?:(?:local|two[- ]player|four[- ]player)\s+)*split[- ]screen\b/iu.test(
          line,
        ),
      );
    if (mode === "MMO")
      return statements.some((line) =>
        /\b(?:is an?|as an?)\s+(?:mmorpg|mmo|massively multiplayer(?: online)?(?: role[- ]playing)? game)\b/iu.test(
          line,
        ),
      );
    return true;
  });
  return value.length || !modes.value.length
    ? { ...modes, value }
    : { state: "missing", reason: "UNSUPPORTED" };
}
