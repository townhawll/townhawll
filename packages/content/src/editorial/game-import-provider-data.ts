import type { Prisma } from "@townhawll/db/runtime-client";
import {
  providerIdentityKey,
  providerMappingKey,
} from "@townhawll/integrations/identity";
import type { GameChildInput } from "../game-child-contracts.ts";
import { EditorialDraftError, type EditorialDocument } from "./contracts.ts";
import { editorialRequirements } from "./document.ts";
type Tx = Prisma.TransactionClient;

export function gameProviderProvenance(document: EditorialDocument) {
  const mappings = new Map(
    document.source.title.mappings.map((mapping) => [
      providerIdentityKey(mapping.identity),
      mapping,
    ]),
  );
  if (document.gameSupplement)
    mappings.set(
      providerIdentityKey(document.gameSupplement.identity),
      document.gameSupplement.provenance,
    );
  return [...mappings.values()];
}

export function identityClaims(document: EditorialDocument) {
  return gameProviderProvenance(document).map((mapping) => ({
    identity: mapping.identity,
    sourceUrl: mapping.sourceUrl,
    fetchedAt: new Date(mapping.fetchedAt),
    sourceUpdatedAt: mapping.sourceUpdatedAt
      ? new Date(mapping.sourceUpdatedAt)
      : null,
  }));
}

export async function providerDefaults(tx: Tx, document: EditorialDocument) {
  const source = document.source;
  if (!("game" in source)) throw new EditorialDraftError("INVALID_INPUT");
  const offered =
    source.game.platforms.state === "known" ? source.game.platforms.value : [];
  const rows = await tx.platformProviderMapping.findMany({
    where: { OR: offered.map(({ identity }) => providerMappingKey(identity)) },
    select: { provider: true, providerId: true, platformId: true },
  });
  const platforms = new Map<
    string,
    NonNullable<
      Extract<GameChildInput, { destination: "GAME_VERSION" }>["platforms"]
    >[number]
  >();
  for (const row of rows) {
    const matching = offered.filter(
      ({ identity }) =>
        providerIdentityKey(identity) === `${row.provider}:${row.providerId}`,
    );
    const dates = new Map(
      matching.flatMap(({ releases }) =>
        releases.flatMap(({ date }) =>
          date.state === "known"
            ? [[JSON.stringify(date.value), date.value] as const]
            : [],
        ),
      ),
    );
    platforms.set(row.platformId, {
      platformId: row.platformId,
      release: dates.size === 1 ? [...dates.values()][0]! : null,
      releaseStatus: null,
    });
  }
  return {
    name: source.title.title,
    description:
      source.title.overview.state === "known"
        ? source.title.overview.value
        : null,
    release:
      source.title.primaryReleaseDate.state === "known"
        ? source.title.primaryReleaseDate.value
        : null,
    platforms: [...platforms.values()],
    requirements: editorialRequirements({
      ...document,
      edits: { ...document.edits, changes: {} },
    }).map(
      ({
        platform,
        tier,
        os,
        cpu,
        gpu,
        ramMb,
        storageMb,
        directX,
        additionalNotes,
      }) => ({
        platform,
        tier,
        os,
        cpu,
        gpu,
        ramMb,
        storageMb,
        directX,
        additionalNotes,
      }),
    ),
  };
}
