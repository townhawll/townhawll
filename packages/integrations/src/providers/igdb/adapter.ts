import { createLogger } from "@townhawll/observability/logger";
import { validateNormalizationPolicy } from "../../normalization/ratings.ts";
import {
  recommendCatalogueMedia,
  validateSelectionPolicy,
  type SelectionPolicy,
} from "../../selection/index.ts";

import {
  gameDetailsCandidateSchema,
  gameSearchPageSchema,
} from "../../game-candidates.ts";
import {
  ProviderHttpError,
  validateProviderResponse,
} from "../../http/index.ts";
import { createIgdbClient, type IgdbClientOptions } from "./client.ts";
import {
  normalizeCompletion,
  normalizeGame,
  normalizeGameSummary,
} from "./normalize.ts";
import {
  detailFields,
  detailInputSchema,
  externalIdSchema,
  searchInputSchema,
  searchQuery,
  summaryFields,
  validateInput,
  type IgdbDetailOptions,
  type IgdbSearchInput,
} from "./queries.ts";
import { completionsSchema, gamesSchema } from "./schemas.ts";
import { missing } from "./values.ts";

export function createIgdbAdapter(
  options: IgdbClientOptions & { selection?: SelectionPolicy } = {},
  dependencies: {
    fetch?: typeof globalThis.fetch;
    now?: () => Date;
    logger?: Pick<ReturnType<typeof createLogger>, "warn">;
  } = {},
) {
  const normalization = validateNormalizationPolicy(options.normalization);
  const selection = validateSelectionPolicy(options.selection);
  const now = dependencies.now ?? (() => new Date());
  const client = createIgdbClient(options, {
    ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}),
    now: () => now().getTime(),
  });
  const logger = dependencies.logger ?? createLogger("integrations.igdb");
  async function operation<T>(
    signal: AbortSignal | undefined,
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), 60_000);
    try {
      return await run(
        AbortSignal.any([deadline.signal, ...(signal ? [signal] : [])]),
      );
    } catch (error) {
      if (signal?.aborted) throw new ProviderHttpError("IGDB", "CANCELLED");
      if (deadline.signal.aborted)
        throw new ProviderHttpError("IGDB", "TIMEOUT");
      throw error;
    } finally {
      clearTimeout(timer);
      deadline.abort();
    }
  }
  async function getGroupName(id: string, entity: "franchise" | "collection") {
    validateInput(externalIdSchema, id);
    return operation(undefined, async (signal) => {
      const rows = await client.request(
        entity === "collection" ? "collections" : "franchises",
        `fields id,name; where id = ${id}; limit 1;`,
        gamesSchema,
        signal,
      );
      return rows.length === 1 && String(rows[0]!.id) === id
        ? rows[0]!.name
        : null;
    });
  }
  async function searchGroups(query: string) {
    const input = validateInput(searchInputSchema, { query });
    return operation(undefined, async (signal) => {
      const groups = await Promise.all(
        (["franchise", "collection"] as const).map(async (entity) => {
          const rows = await client.request(
            entity === "collection" ? "collections" : "franchises",
            `fields id,name; where name ~ *"${input.query}"*; sort id asc; limit 10;`,
            gamesSchema,
            signal,
          );
          return rows.map((row) => ({
            identity: { provider: "IGDB" as const, entity, id: String(row.id) },
            name: row.name,
          }));
        }),
      );
      return groups.flat();
    });
  }
  async function groupMembers(id: string, entity: "collection" | "franchise") {
    validateInput(externalIdSchema, id);
    const filter =
      entity === "collection"
        ? `collections = (${id})`
        : `(franchises = (${id}) | franchise = ${id})`;
    return operation(undefined, async (signal) => {
      const games = await client.request(
        "games",
        `fields id,name; where ${filter}; sort id asc; limit 50;`,
        gamesSchema,
        signal,
      );
      return games.map((game) => ({ id: String(game.id), name: game.name }));
    });
  }
  async function searchGames(input: IgdbSearchInput) {
    const values = validateInput(searchInputSchema, input);
    return operation(values.signal, async (signal) => {
      const games = await client.request(
        "games",
        searchQuery(values),
        gamesSchema,
        signal,
      );
      if (games.length > values.limit + 1)
        throw new ProviderHttpError("IGDB", "INVALID_RESPONSE");
      return validateProviderResponse("IGDB", gameSearchPageSchema, {
        offset: values.offset,
        limit: values.limit,
        nextOffset:
          games.length > values.limit && values.offset + values.limit <= 10_000
            ? values.offset + values.limit
            : null,
        results: games
          .slice(0, values.limit)
          .map((game) => normalizeGameSummary(game, now().toISOString())),
      });
    });
  }
  async function getGameSummary(id: string, signal?: AbortSignal) {
    validateInput(externalIdSchema, id);
    return operation(signal, async (activeSignal) => {
      const games = await client.request(
        "games",
        `fields ${summaryFields}; where id = ${id}; limit 1;`,
        gamesSchema,
        activeSignal,
      );
      if (!games.length) return null;
      if (games.length !== 1 || String(games[0]!.id) !== id)
        throw new ProviderHttpError("IGDB", "INVALID_RESPONSE");
      return normalizeGameSummary(games[0]!, now().toISOString());
    });
  }
  async function getGame(id: string, input: IgdbDetailOptions = {}) {
    validateInput(externalIdSchema, id);
    const values = validateInput(detailInputSchema, input);
    return operation(values.signal, async (signal) => {
      const games = await client.request(
        "games",
        `fields ${detailFields}; where id = ${id}; limit 1;`,
        gamesSchema,
        signal,
      );
      if (!games.length) return null;
      const game = games[0];
      if (games.length !== 1 || !game || String(game.id) !== id)
        throw new ProviderHttpError("IGDB", "INVALID_RESPONSE");
      const result = normalizeGame(game, now().toISOString(), normalization);
      const source = result.title.mappings[0];
      if (!source) throw new ProviderHttpError("IGDB", "INVALID_RESPONSE");
      if (values.includeCompletionTime) {
        try {
          const times = await client.request(
            "game_time_to_beats",
            `fields id,game_id,hastily,normally,completely,count,updated_at; where game_id = ${id}; limit 1;`,
            completionsSchema,
            signal,
          );
          const time = times[0];
          if (time && String(time.game_id) !== id)
            throw new ProviderHttpError("IGDB", "INVALID_RESPONSE");
          result.game.completionTime = time
            ? normalizeCompletion(time, source)
            : missing();
        } catch (error) {
          if (
            signal.aborted ||
            !(error instanceof ProviderHttpError) ||
            error.code === "CANCELLED" ||
            error.code === "INVALID_REQUEST"
          )
            throw error;
          result.game.completionTime = missing("UNAVAILABLE");
          result.issues.push({
            section: "completionTime",
            code: error.code,
            identity: result.title.identity,
          });
          logger.warn(
            {
              event: "provider.section_unavailable",
              provider: "IGDB",
              section: "completionTime",
              providerEntityId: id,
              code: error.code,
              status: error.status,
            },
            "IGDB supplementary data unavailable.",
          );
        }
      }
      return validateProviderResponse("IGDB", gameDetailsCandidateSchema, {
        ...result,
        recommendations: recommendCatalogueMedia(result, { policy: selection }),
      });
    });
  }
  async function getRelatedGames(ids: readonly string[], signal?: AbortSignal) {
    const requested = [
      ...new Set(ids.map((id) => validateInput(externalIdSchema, id))),
    ];
    if (requested.length > 24)
      throw new ProviderHttpError("IGDB", "INVALID_REQUEST");
    if (!requested.length) return [];
    return operation(signal, async (activeSignal) => {
      const games = await client.request(
        "games",
        `fields ${detailFields}; where id = (${requested.join(",")}); limit ${requested.length};`,
        gamesSchema,
        activeSignal,
      );
      const returned = games.map(({ id }) => String(id));
      if (
        new Set(returned).size !== returned.length ||
        returned.some((id) => !requested.includes(id))
      )
        throw new ProviderHttpError("IGDB", "INVALID_RESPONSE");
      return games.map((game) =>
        validateProviderResponse(
          "IGDB",
          gameDetailsCandidateSchema,
          normalizeGame(game, now().toISOString(), normalization),
        ),
      );
    });
  }
  async function getGameChildren(parentId: string, signal?: AbortSignal) {
    validateInput(externalIdSchema, parentId);
    return operation(signal, async (activeSignal) => {
      const games = await client.request(
        "games",
        `fields ${detailFields}; where (parent_game = ${parentId} | version_parent = ${parentId}) & id != ${parentId}; sort id asc; limit 25;`,
        gamesSchema,
        activeSignal,
      );
      if (
        games.length > 25 ||
        new Set(games.map(({ id }) => id)).size !== games.length ||
        games.some(
          ({ id, parent_game, version_parent }) =>
            String(id) === parentId ||
            (String(parent_game?.id) !== parentId &&
              String(version_parent?.id) !== parentId),
        )
      )
        throw new ProviderHttpError("IGDB", "INVALID_RESPONSE");
      return {
        games: games
          .slice(0, 24)
          .map((game) =>
            validateProviderResponse(
              "IGDB",
              gameDetailsCandidateSchema,
              normalizeGame(game, now().toISOString(), normalization),
            ),
          ),
        truncated: games.length > 24,
      };
    });
  }
  return {
    getGroupName,
    searchGroups,
    groupMembers,
    searchGames,
    getGameSummary,
    getGame,
    getRelatedGames,
    getGameChildren,
  };
}
export type IgdbAdapter = ReturnType<typeof createIgdbAdapter>;
