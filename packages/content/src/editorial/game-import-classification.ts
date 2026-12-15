import type { Prisma } from "@townhawll/db/runtime-client";
import type { GameRelationshipCandidate } from "@townhawll/integrations/game-candidates";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { lookupCatalogueProviderMappings } from "../provider-identity-repository.ts";
import type {
  GameImportClassification,
  RelatedGameReviewReason,
} from "../game-child-contracts.ts";
import type { EditorialDocument } from "./contracts.ts";

type Destination = GameImportClassification["destination"];

export function isRelatedGameChildLink(
  link: GameRelationshipCandidate,
  childKey: string,
  parentKey?: string,
) {
  const sourceKey = providerIdentityKey(link.sourceIdentity);
  const targetKey = providerIdentityKey(link.targetIdentity);
  if (sourceKey === childKey) return !parentKey || targetKey === parentKey;
  return (
    sourceKey === parentKey &&
    targetKey === childKey &&
    providerIdentityKey(link.provenance.identity) === parentKey &&
    [
      "dlcs",
      "expansions",
      "standalone_expansions",
      "remakes",
      "remasters",
      "expanded_games",
      "ports",
      "forks",
    ].includes(link.sourceField)
  );
}

export function gameImportSuggestion(
  {
    source,
    gameSupplement,
  }: Pick<EditorialDocument, "source" | "gameSupplement">,
  related: readonly GameRelationshipCandidate[] = [],
  parentKey?: string,
) {
  if (!("game" in source) || source.title.type !== "GAME") return null;
  const type = source.title.metadata.gameType;
  const raw = source.game.sourceGameType;
  const label =
    raw.state === "known" ? raw.value.toLowerCase().replace(/[^a-z]/g, "") : "";
  const sourceKey = providerIdentityKey(source.title.identity);
  const links = [
    ...(source.game.relationships.state === "known"
      ? source.game.relationships.value
      : []),
    ...related,
  ];
  const childLinks = links.filter((link) =>
    isRelatedGameChildLink(link, sourceKey, parentKey),
  );
  const has = (...fields: string[]) =>
    childLinks.some(({ sourceField }) => fields.includes(sourceField));
  const result = (
    state: "CLASSIFIED" | "NEEDS_REVIEW" | "UNSUPPORTED",
    choices: Destination[],
    reason:
      | RelatedGameReviewReason
      | "COMMERCIAL_PRODUCT"
      | "UNOFFICIAL_MOD"
      | null = null,
  ) => ({
    type,
    providerLabel: raw.state === "known" ? raw.value : null,
    supported: state !== "UNSUPPORTED",
    state,
    preferredDestination: choices[0] ?? null,
    choices,
    reason,
  });
  const commercial =
    /\b(?:bundle|currency pack|points pack|virtual currency|cash card|currency card)\b/i;
  if (
    type === "BUNDLE" ||
    ["bundle", "pack", "currency", "virtualcurrency", "consumable"].includes(
      label,
    ) ||
    links.some(
      (link) =>
        link.sourceField === "bundles" &&
        providerIdentityKey(link.targetIdentity) === sourceKey,
    )
  )
    return result("UNSUPPORTED", [], "COMMERCIAL_PRODUCT");
  if (
    [
      "mod",
      "modification",
      "fanmod",
      "unofficialmod",
      "fanmodification",
      "unofficialmodification",
    ].includes(label) ||
    gameSupplement?.sourceAppType.toLowerCase() === "mod"
  )
    return result("UNSUPPORTED", [], "UNOFFICIAL_MOD");
  // Marketing text can flag a record for review, never establish its type.
  if (commercial.test(source.title.title))
    return result("NEEDS_REVIEW", ["TITLE"], "POSSIBLE_COMMERCIAL_PRODUCT");

  const explicitVersion =
    [
      "port",
      "enhanced",
      "enhancededition",
      "expandedgame",
      "remaster",
    ].includes(label) ||
    type === "REMASTER" ||
    (type !== "EDITION" &&
      has("expanded_games") &&
      /\benhanced\b/i.test(source.title.title));
  const independent = ["REMAKE", "STANDALONE_EXPANSION", "EXPANSION"].includes(
    type,
  );
  const roles = new Set<Destination>();
  if (explicitVersion) roles.add("GAME_VERSION");
  else if (type === "EDITION") roles.add("GAME_EDITION");
  if (type === "DLC" || gameSupplement?.appType === "DLC")
    roles.add("GAME_ADD_ON");
  if (independent) roles.add("TITLE");
  if (has("ports", "remasters")) roles.add("GAME_VERSION");
  if (has("dlcs")) roles.add("GAME_ADD_ON");
  if (
    has("remakes", "standalone_expansions", "expansions") ||
    links.some(
      (link) =>
        ["SEQUEL", "PREQUEL", "SPIN_OFF", "REBOOT"].includes(link.type) &&
        [link.sourceIdentity, link.targetIdentity].some(
          (identity) => providerIdentityKey(identity) === sourceKey,
        ),
    )
  )
    roles.add("TITLE");
  // IGDB uses these fields for both commercial editions and enhanced versions.
  if (
    has("expanded_games", "version_parent") &&
    !explicitVersion &&
    !has("ports", "remasters")
  )
    roles.add("GAME_EDITION");
  if (type === "MAIN_GAME" && roles.size && !explicitVersion)
    roles.add("TITLE");

  const conflictingParent =
    parentKey &&
    links.some(
      (link) =>
        providerIdentityKey(link.sourceIdentity) === sourceKey &&
        providerIdentityKey(link.targetIdentity) !== parentKey &&
        (link.sourceField === "parent_game" ||
          (link.sourceField === "version_parent" && !has("parent_game"))),
    );
  if (
    roles.size > 1 ||
    (conflictingParent && [...roles].some((role) => role !== "TITLE"))
  )
    return result(
      "NEEDS_REVIEW",
      [
        ...new Set<Destination>([
          ...roles,
          "TITLE",
          "GAME_VERSION",
          "GAME_EDITION",
          "GAME_ADD_ON",
        ]),
      ],
      conflictingParent ? "CONFLICTING_PARENT" : "CONFLICTING_EVIDENCE",
    );
  if (type === "EXPANSION")
    return result("NEEDS_REVIEW", ["TITLE", "GAME_ADD_ON"], "EXPANSION_SCOPE");
  const [role] = roles;
  if (role === "GAME_VERSION")
    return result("CLASSIFIED", type === "REMASTER" ? [role, "TITLE"] : [role]);
  if (role) return result("CLASSIFIED", [role]);
  if (type === "MAIN_GAME" && !has("parent_game", "forks"))
    return result("CLASSIFIED", ["TITLE"]);
  return result(
    "NEEDS_REVIEW",
    ["TITLE", "GAME_VERSION", "GAME_EDITION", "GAME_ADD_ON"],
    "INSUFFICIENT_EVIDENCE",
  );
}

export function matchesGameClassificationEvidence(
  document: EditorialDocument,
  selection: GameImportClassification,
) {
  const suggestion = gameImportSuggestion(document);
  if (
    !suggestion?.supported ||
    suggestion.preferredDestination !== selection.destination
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
      suggestion.choices.includes("TITLE") &&
      document.edits.changes.gameMetadata?.gameType ===
        document.gameClassification.kind
    );
  const edited =
    document.edits.changes.gameMetadata?.gameType ?? suggestion.type;
  return (
    suggestion.state === "CLASSIFIED" &&
    suggestion.preferredDestination === "TITLE" &&
    edited === suggestion.type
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
      ([
        "parent_game",
        "version_parent",
        "ports",
        "expanded_games",
        "remasters",
      ].includes(link.sourceField) ||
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
