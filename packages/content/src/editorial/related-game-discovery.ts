import type { Prisma } from "@townhawll/db/runtime-client";
import type {
  PublicationStatus,
  CatalogueImportDestination,
} from "@townhawll/db/runtime-client";
import { PERMISSION, hasPermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { takeRateLimit } from "@townhawll/cache";
import { createIgdbAdapter } from "@townhawll/integrations/igdb";
import type {
  GameDetailsCandidate,
  GameRelationshipCandidate,
} from "@townhawll/integrations/game-candidates";
import {
  providerIdentityKey,
  type ProviderIdentity,
} from "@townhawll/integrations/identity";
import { providerDiscovery } from "../discovery-providers.ts";
import { lookupCatalogueProviderMappings } from "../provider-identity-repository.ts";
import {
  relatedGameCandidateSchema,
  type GameChildInput,
  type RelatedGameCandidate,
  type RelatedGameReview,
} from "../game-child-contracts.ts";
import { canonicalIdSchema } from "../contracts.ts";
import { EditorialDraftError } from "./contracts.ts";
import { initialEditorialDocument } from "./document.ts";
import {
  gameImportSuggestion,
  isRelatedGameChildLink,
} from "./game-import-classification.ts";
import {
  gameProviderProvenance,
  providerDefaults,
} from "./game-import-provider-data.ts";

type Db = Prisma.TransactionClient;
type Providers = {
  game: ReturnType<typeof createIgdbAdapter>["getGame"];
  games: ReturnType<typeof createIgdbAdapter>["getRelatedGames"];
  children?: ReturnType<typeof createIgdbAdapter>["getGameChildren"];
  supplement: typeof providerDiscovery.supplement;
};
let igdb: ReturnType<typeof createIgdbAdapter> | undefined;
const defaultProviders: Providers = {
  game: (...args) => (igdb ??= createIgdbAdapter()).getGame(...args),
  games: (...args) => (igdb ??= createIgdbAdapter()).getRelatedGames(...args),
  children: (...args) =>
    (igdb ??= createIgdbAdapter()).getGameChildren(...args),
  supplement: (...args) => providerDiscovery.supplement(...args),
};

const owner = { id: true, publicationStatus: true, deletedAt: true } as const;
const gameChild = { ...owner, name: true, parentTitleId: true } as const;
export type RelatedGameIdentityMatch = {
  key: string;
  destination: CatalogueImportDestination;
  id: string;
  name: string;
  parentTitleId: string | null;
  publicationStatus: PublicationStatus;
  deleted: boolean;
};
export async function resolveRelatedGameIdentities(
  db: Db,
  identities: readonly ProviderIdentity[],
) {
  if (!identities.length) return [];
  const matches = await lookupCatalogueProviderMappings(db, identities, {
    provider: true,
    providerId: true,
    title: { select: { ...owner, title: true } },
    gameVersion: { select: gameChild },
    gameEdition: { select: gameChild },
    gameAddOn: { select: gameChild },
  });
  return matches.flatMap<RelatedGameIdentityMatch>((match) => {
    const key = `${match.provider}:${match.providerId}`;
    if (match.title) {
      const { id, title, publicationStatus, deletedAt } = match.title;
      return [
        {
          key,
          destination: "TITLE",
          id,
          name: title,
          parentTitleId: null,
          publicationStatus,
          deleted: deletedAt !== null,
        },
      ];
    }
    const child = match.gameVersion ?? match.gameEdition ?? match.gameAddOn;
    return child
      ? [
          {
            key,
            destination: match.gameVersion
              ? "GAME_VERSION"
              : match.gameEdition
                ? "GAME_EDITION"
                : "GAME_ADD_ON",
            id: child.id,
            name: child.name,
            parentTitleId: child.parentTitleId,
            publicationStatus: child.publicationStatus,
            deleted: child.deletedAt !== null,
          },
        ]
      : [];
  });
}

function normalizedDocument(
  source: GameDetailsCandidate,
  supplement?: Awaited<ReturnType<Providers["supplement"]>>,
) {
  return initialEditorialDocument({
    kind: "UNSAVED_EDITORIAL_CANDIDATE",
    version: 1,
    generatedAt: source.title.mappings[0]!.fetchedAt,
    candidate: source,
    ...(supplement && { gameSupplement: supplement }),
    duplicates: { exact: [], possible: [], truncated: false },
    validation: { errors: [], warnings: [], missing: [] },
  });
}

function relationships(source: GameDetailsCandidate) {
  return source.game.relationships.state === "known"
    ? source.game.relationships.value
    : [];
}

export function createRelatedGameDiscovery(
  db: Db,
  providers: Providers = defaultProviders,
) {
  async function fromSource(
    source: GameDetailsCandidate,
    signal?: AbortSignal,
  ) {
    const parentId = source.title.identity.id;
    const parentKey = providerIdentityKey(source.title.identity);
    const adjacent = new Map<string, GameRelationshipCandidate[]>();
    const reverse = await providers.children?.(parentId, signal).catch(() => {
      signal?.throwIfAborted();
      return null;
    });
    const cached = new Map(
      reverse?.games.map((game) => [game.title.identity.id, game]),
    );
    for (const id of cached.keys()) adjacent.set(id, []);
    const excludedIds = new Set<string>();
    for (const link of relationships(source)) {
      const incoming = providerIdentityKey(link.targetIdentity) === parentKey;
      if (!incoming && providerIdentityKey(link.sourceIdentity) !== parentKey)
        continue;
      const target = incoming ? link.sourceIdentity : link.targetIdentity;
      if (
        target.provider !== "IGDB" ||
        target.entity !== "game" ||
        target.id === parentId
      )
        continue;
      if (!incoming && link.sourceField === "bundles") {
        excludedIds.add(target.id);
        continue;
      }
      const row = adjacent.get(target.id) ?? [];
      row.push(link);
      adjacent.set(target.id, row);
    }
    for (const id of excludedIds) adjacent.delete(id);
    const ids = [...adjacent.keys()].slice(0, 24);
    const missingIds = ids.filter((id) => !cached.has(id));
    const loaded = new Map(
      (missingIds.length ? await providers.games(missingIds, signal) : []).map(
        (game) => [game.title.identity.id, game],
      ),
    );
    const games = ids.flatMap((id) => {
      const game = cached.get(id) ?? loaded.get(id);
      return game ? [game] : [];
    });
    const versions = games.filter(
      (game) =>
        game.game.confirmedSteamIdentities.state === "known" &&
        game.game.confirmedSteamIdentities.value.length === 1 &&
        gameImportSuggestion(
          { source: game },
          adjacent.get(game.title.identity.id),
          parentKey,
        )?.preferredDestination === "GAME_VERSION",
    );
    const steam = new Map<
      string,
      Awaited<ReturnType<Providers["supplement"]>>
    >();
    const steamUnavailable: string[] = [];
    for (let index = 0; index < Math.min(versions.length, 6); index += 3) {
      const batch = versions.slice(index, index + 3);
      const results = await Promise.allSettled(
        batch.map((game) => providers.supplement(game, signal)),
      );
      signal?.throwIfAborted();
      results.forEach((result, i) => {
        const id = batch[i]!.title.identity.id;
        if (result.status === "fulfilled" && result.value)
          steam.set(id, result.value);
        else steamUnavailable.push(id);
      });
    }
    const candidates: RelatedGameCandidate[] = [];
    const independent = [];
    const needsReview: RelatedGameReview[] = [];
    const reviewCandidates: RelatedGameCandidate[] = [];
    for (const game of games) {
      const id = game.title.identity.id;
      const document = normalizedDocument(game, steam.get(id));
      const parentLinks = adjacent.get(id) ?? [];
      const suggestion = gameImportSuggestion(document, parentLinks, parentKey);
      if (!suggestion?.supported) {
        excludedIds.add(id);
        continue;
      }
      const sourceKey = providerIdentityKey(game.title.identity);
      const ownLinks = relationships(game).filter(
        (link) =>
          providerIdentityKey(link.sourceIdentity) === sourceKey &&
          ["parent_game", "version_parent"].includes(link.sourceField),
      );
      const relationshipEvidence = [...parentLinks, ...ownLinks].slice(0, 20);
      const evidence = [
        ...new Set(relationshipEvidence.map(({ sourceField }) => sourceField)),
      ];
      const hasParentEvidence = relationshipEvidence.some(
        (link) =>
          isRelatedGameChildLink(link, sourceKey, parentKey) &&
          [
            "parent_game",
            "version_parent",
            "expanded_games",
            "ports",
            "remasters",
            "dlcs",
            "expansions",
          ].includes(link.sourceField),
      );
      const destinations = suggestion.choices.filter(
        (choice) => choice !== "TITLE",
      );
      const preferred = suggestion.preferredDestination;
      const destination = hasParentEvidence
        ? preferred && preferred !== "TITLE"
          ? preferred
          : destinations[0]
        : undefined;
      const claims = gameProviderProvenance(document);
      const requiresClassification =
        suggestion.state === "NEEDS_REVIEW" ||
        (!hasParentEvidence && preferred !== "TITLE");
      if (requiresClassification) {
        needsReview.push({
          identity: game.title.identity,
          name: game.title.title,
          providerCategory: suggestion.providerLabel ?? suggestion.type,
          reason:
            suggestion.reason &&
            suggestion.reason !== "COMMERCIAL_PRODUCT" &&
            suggestion.reason !== "UNOFFICIAL_MOD"
              ? suggestion.reason
              : "PARENT_EVIDENCE_REQUIRED",
          destinations: destination ? suggestion.choices : ["TITLE"],
          evidence: relationshipEvidence,
          ...(destination && { candidateId: id }),
        });
      }
      if (!destination && !requiresClassification) {
        const title = game.title;
        independent.push({
          identity: title.identity,
          name: title.title,
          providerCategory: suggestion.providerLabel ?? suggestion.type,
          description:
            title.overview.state === "known" ? title.overview.value : null,
          release:
            title.primaryReleaseDate.state === "known"
              ? title.primaryReleaseDate.value
              : null,
          evidence,
          relationshipEvidence,
        });
      }
      if (!destination) continue;
      const { name, description, release, platforms, requirements } =
        await providerDefaults(db, document);
      const base = {
        name,
        description: description?.slice(0, 12000) ?? null,
        release,
      };
      const proposed: GameChildInput =
        destination === "GAME_VERSION"
          ? {
              ...base,
              destination,
              kind:
                suggestion.type === "REMASTER"
                  ? "REMASTER"
                  : suggestion.providerLabel?.toLowerCase().includes("expand")
                    ? "ENHANCED"
                    : "TECHNICAL",
              platforms,
              requirements,
            }
          : destination === "GAME_EDITION"
            ? {
                ...base,
                destination,
                platformIds: platforms.map(({ platformId }) => platformId),
              }
            : {
                ...base,
                destination,
                kind:
                  suggestion.type === "EXPANSION" ? "SMALL_EXPANSION" : "DLC",
              };
      const parentLink =
        game.game.relationships.state === "known"
          ? game.game.relationships.value.find(
              (link) =>
                link.sourceField === "version_parent" &&
                link.sourceIdentity.id === id,
            )
          : undefined;
      (requiresClassification ? reviewCandidates : candidates).push(
        relatedGameCandidateSchema.parse({
          id,
          proposed,
          claims,
          evidence,
          relationshipEvidence,
          destinations,
          providerCategory: suggestion.providerLabel ?? suggestion.type,
          requiresClassification,
          ...(requiresClassification && { reviewOnly: true }),
          ...(destination === "GAME_EDITION" &&
          parentLink &&
          parentLink.targetIdentity.id !== parentId
            ? { versionCandidateId: parentLink.targetIdentity.id }
            : {}),
        }),
      );
    }
    const childCandidates = [...candidates, ...reviewCandidates];
    const versionIds = new Set(
      childCandidates
        .filter(({ proposed }) => proposed.destination === "GAME_VERSION")
        .map(({ id }) => id),
    );
    for (const candidate of childCandidates)
      if (
        candidate.versionCandidateId &&
        !versionIds.has(candidate.versionCandidateId)
      )
        delete candidate.versionCandidateId;
    const matches = await resolveRelatedGameIdentities(db, [
      ...childCandidates.flatMap(({ claims }) =>
        claims.map(({ identity }) => identity),
      ),
      ...independent.map(({ identity }) => identity),
      ...needsReview.map(({ identity }) => identity),
    ]);
    return {
      candidates,
      independent,
      needsReview,
      reviewCandidates,
      excludedIds: [...excludedIds],
      matches,
      truncated: adjacent.size > ids.length || reverse?.truncated === true,
      reverseUnavailable: reverse === null,
      unavailableIds: ids.filter(
        (id) => !games.some(({ title }) => title.identity.id === id),
      ),
      steamUnavailable,
      steamDeferred: versions.slice(6).map(({ title }) => title.identity.id),
    };
  }
  async function refresh(identity: ProviderIdentity, signal?: AbortSignal) {
    if (identity.provider !== "IGDB" || identity.entity !== "game")
      throw new EditorialDraftError("GAME_CHILD_DISCOVERY_UNAVAILABLE");
    try {
      const source = await providers.game(
        identity.id,
        signal ? { signal } : {},
      );
      if (source) return await fromSource(source, signal);
    } catch {
      signal?.throwIfAborted();
    }
    throw new EditorialDraftError("GAME_CHILD_DISCOVERY_UNAVAILABLE");
  }
  return {
    fromSource,
    refresh,
    async forCatalogue(
      staff: StaffContext,
      titleId: string,
      signal?: AbortSignal,
    ) {
      if (
        staff.accountStatus !== "ACTIVE" ||
        !hasPermission(staff.roles, PERMISSION.CONTENT_READ)
      )
        throw new EditorialDraftError("FORBIDDEN");
      if (!canonicalIdSchema.safeParse(titleId).success)
        throw new EditorialDraftError("INVALID_INPUT");
      const limit = await takeRateLimit({
        namespace: "catalogue-related-games",
        signal: staff.userId,
        limit: 10,
        windowSeconds: 60,
      });
      if (!limit.allowed) throw new EditorialDraftError("RATE_LIMITED");
      const game = await db.title.findFirst({
        where: { id: titleId, type: "GAME", deletedAt: null },
        select: {
          providerMappings: {
            where: { provider: "IGDB", providerId: { startsWith: "game:" } },
            select: { providerId: true },
            take: 2,
          },
        },
      });
      if (!game) throw new EditorialDraftError("NOT_FOUND");
      if (game.providerMappings.length !== 1)
        throw new EditorialDraftError("GAME_CHILD_DISCOVERY_UNAVAILABLE");
      return refresh(
        {
          provider: "IGDB",
          entity: "game",
          id: game.providerMappings[0]!.providerId.slice(5),
        },
        signal,
      );
    },
  };
}
export type RelatedGameDiscoveryResult = Awaited<
  ReturnType<ReturnType<typeof createRelatedGameDiscovery>["fromSource"]>
>;
