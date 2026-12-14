import type { Prisma } from "@townhawll/db/runtime-client";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { lookupCatalogueProviderMappings } from "../provider-identity-repository.ts";
import type { GameImportClassification } from "../game-child-contracts.ts";
import type { EditorialDocument } from "./contracts.ts";

export function gameImportSuggestion({ source }: EditorialDocument) {
  if (!("game" in source) || source.title.type !== "GAME") return null;
  const type = source.title.metadata.gameType;
  const raw = source.game.sourceGameType;
  const label =
    raw.state === "known" ? raw.value.toLowerCase().replace(/[^a-z]/g, "") : "";
  const baseline = {
    type,
    providerLabel: raw.state === "known" ? raw.value : null,
  };
  if (type === "BUNDLE" || label === "bundle" || label === "pack")
    return {
      ...baseline,
      supported: false,
      choices: [] as GameImportClassification["destination"][],
    };
  const choices: GameImportClassification["destination"][] =
    label === "port" || label === "expandedgame" || label === "enhanced"
      ? label === "port"
        ? ["GAME_VERSION"]
        : ["GAME_VERSION", "GAME_EDITION"]
      : type === "EDITION"
        ? ["GAME_EDITION"]
        : type === "REMASTER"
          ? ["GAME_VERSION", "TITLE"]
          : type === "EXPANSION"
            ? ["TITLE", "GAME_ADD_ON"]
            : type === "DLC"
              ? ["GAME_ADD_ON", "TITLE"]
              : ["TITLE"];
  return { ...baseline, supported: true, choices };
}

export function matchesGameClassificationEvidence(
  document: EditorialDocument,
  selection: GameImportClassification,
) {
  const suggestion = gameImportSuggestion(document);
  if (
    !suggestion?.supported ||
    !suggestion.choices.includes(selection.destination)
  )
    return false;
  if (selection.destination !== "TITLE") return true;
  switch (suggestion.type) {
    case "DLC":
    case "EXPANSION":
      return selection.kind === "EXPANSION";
    case "REMASTER":
      return selection.kind === "REMASTER";
    case "REMAKE":
      return selection.kind === "REMAKE";
    case "STANDALONE_EXPANSION":
      return selection.kind === "STANDALONE_EXPANSION";
    default:
      return selection.kind === "MAIN_GAME";
  }
}

export function canonicalGameClassificationReady(document: EditorialDocument) {
  const suggestion = gameImportSuggestion(document);
  if (!suggestion) return true;
  if (document.gameClassification)
    return (
      suggestion.supported &&
      document.edits.changes.gameMetadata?.gameType ===
        document.gameClassification.kind
    );
  const edited =
    document.edits.changes.gameMetadata?.gameType ?? suggestion.type;
  return (
    suggestion.supported &&
    suggestion.choices.length === 1 &&
    suggestion.choices[0] === "TITLE" &&
    edited === suggestion.type &&
    (suggestion.type !== "OTHER" || suggestion.providerLabel === null)
  );
}

export async function resolveGameParent(
  db: Pick<Prisma.TransactionClient, "titleProviderMapping">,
  { source }: EditorialDocument,
) {
  const links =
    "game" in source && source.game.relationships.state === "known"
      ? source.game.relationships.value
      : [];
  const sourceKey = providerIdentityKey(source.title.identity);
  const evidence = links.filter(
    (link) =>
      providerIdentityKey(link.sourceIdentity) === sourceKey &&
      (["parent_game", "version_parent"].includes(link.sourceField) ||
        [
          "DLC",
          "EXPANSION",
          "STANDALONE_EXPANSION",
          "EDITION",
          "REMASTER",
        ].includes(link.type)),
  );
  const rows = await lookupCatalogueProviderMappings(
    db,
    evidence.map(({ targetIdentity }) => targetIdentity),
    {
      provider: true,
      providerId: true,
      title: {
        select: {
          id: true,
          title: true,
          deletedAt: true,
          publicationStatus: true,
          game: { select: { titleId: true } },
        },
      },
    },
  );
  const priority = new Map<string, number>();
  for (const { targetIdentity, sourceField } of evidence) {
    const key = providerIdentityKey(targetIdentity);
    const rank = ["parent_game", "version_parent"].includes(sourceField)
      ? 0
      : 1;
    priority.set(key, Math.min(priority.get(key) ?? 2, rank));
  }
  const orderedRows = rows
    .map((row, index) => ({ row, index }))
    .sort(
      (left, right) =>
        (priority.get(`${left.row.provider}:${left.row.providerId}`) ?? 2) -
          (priority.get(`${right.row.provider}:${right.row.providerId}`) ??
            2) || left.index - right.index,
    )
    .map(({ row }) => row);
  const matches = new Map<string, { id: string; name: string }>();
  for (const { title } of orderedRows)
    if (
      title?.game &&
      !title.deletedAt &&
      !["ARCHIVED", "HIDDEN"].includes(title.publicationStatus)
    )
      matches.set(title.id, { id: title.id, name: title.title });
  const candidates = [...matches.values()];
  return {
    status:
      candidates.length === 1
        ? "RESOLVED"
        : candidates.length > 1
          ? "AMBIGUOUS"
          : "MISSING",
    candidates,
    evidence,
  } as const;
}
