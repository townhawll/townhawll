import { createTmdbAdapter } from "@townhawll/integrations/tmdb";
import { createIgdbAdapter } from "@townhawll/integrations/igdb";
import {
  providerIdentityKey,
  providerMappingKey,
} from "@townhawll/integrations/identity";
import { EditorialDraftError, type EditorialDocument } from "./contracts.ts";
import { values } from "./document.ts";
import { franchiseEvidence, franchiseNameKey } from "./franchise-evidence.ts";

type Database = typeof import("@townhawll/db").db;
type FranchiseRow = Pick<
  Awaited<ReturnType<Database["franchise"]["findFirstOrThrow"]>>,
  "id" | "name" | "type"
>;

export async function discoverGameAdaptation(
  source: EditorialDocument["source"],
) {
  if (!franchiseEvidence(source).gameAdaptation) return [];
  const name = source.title.title;
  const key = franchiseNameKey(name);
  if (!key || name.length > 100) return [];
  const igdb = createIgdbAdapter();
  const groups = (await igdb.searchGroups(name)).filter(
    (group) => franchiseNameKey(group.name) === key,
  );
  // A named group alone could be a homonym. Require a same-name game in that group.
  const gameMatches = await Promise.all(
    groups.slice(0, 4).map(async (group) => ({
      group,
      games: (
        await igdb.groupMembers(group.identity.id, group.identity.entity)
      ).filter((game) => franchiseNameKey(game.name) === key),
    })),
  );
  const supported = gameMatches.filter((result) => result.games.length > 0);
  const properties = supported.filter(
    ({ group }) => group.identity.entity === "franchise",
  );
  return properties.length ? properties : supported;
}

export async function searchExternalFranchises(
  type: EditorialDocument["source"]["title"]["type"],
  query: string,
) {
  return type === "GAME"
    ? createIgdbAdapter().searchGroups(query)
    : createTmdbAdapter().searchCollections(query);
}

export async function verifyNewFranchises(
  document: EditorialDocument,
  previous: EditorialDocument,
) {
  const known = [
    ...values(document.source.franchises),
    ...(previous.edits.externalFranchises ?? []),
  ];
  for (const row of document.edits.externalFranchises ?? []) {
    if (
      (document.edits.changes.franchises?.state === "known"
        ? document.edits.changes.franchises.value
        : []
      ).some(
        (group) =>
          providerIdentityKey(group.identity) ===
          providerIdentityKey(row.identity),
      )
    )
      throw new EditorialDraftError("INVALID_INPUT");
    if (
      known.some(
        (group) =>
          providerIdentityKey(group.identity) ===
            providerIdentityKey(row.identity) && group.name === row.name,
      )
    )
      continue;
    const { identity } = row;
    if (identity.provider === "IGDB" && document.source.title.type !== "GAME") {
      const matches = await discoverGameAdaptation(document.source);
      if (
        matches.some(
          ({ group }) =>
            providerIdentityKey(group.identity) ===
              providerIdentityKey(identity) && group.name === row.name,
        )
      )
        continue;
      throw new EditorialDraftError("INVALID_INPUT");
    }
    const name =
      identity.provider === "IGDB" &&
      document.source.title.type === "GAME" &&
      (identity.entity === "collection" || identity.entity === "franchise")
        ? await createIgdbAdapter().getGroupName(identity.id, identity.entity)
        : identity.provider === "TMDB" &&
            identity.entity === "collection" &&
            document.source.title.type !== "GAME"
          ? await createTmdbAdapter().getCollectionName(identity.id)
          : null;
    if (name !== row.name) throw new EditorialDraftError("INVALID_INPUT");
  }
}

export async function validateFranchiseSelections(
  database: Database,
  document: EditorialDocument,
) {
  const selected = document.edits.catalogueFranchises ?? [];
  const field = document.edits.changes.franchises;
  const external = [
    ...(field?.state === "known" ? field.value : []),
    ...(document.edits.externalFranchises ?? []),
  ];
  const selectedNames = new Set(
    [...selected, ...external].map(({ name }) => franchiseNameKey(name)),
  );
  for (const { name } of document.edits.manualFranchises ?? []) {
    if (
      selectedNames.has(franchiseNameKey(name)) ||
      (await findCatalogueFranchiseByName(database, name))
    )
      throw new EditorialDraftError("FRANCHISE_NAME_EXISTS");
  }
  const ids = new Set(selected.map((row) => row.id));
  if (selected.length) {
    const rows = await database.franchise.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, name: true },
    });
    if (
      selected.some(
        (item) =>
          !rows.some((row) => row.id === item.id && row.name === item.name),
      )
    )
      throw new EditorialDraftError("INVALID_INPUT");
  }
  if (external.length && external.length + selected.length > 1) {
    const mappings = await database.franchiseProviderMapping.findMany({
      where: {
        OR: external.map((row) => {
          const key = providerMappingKey(row.identity);
          return {
            provider: key.provider,
            providerFranchiseId: key.providerId,
          };
        }),
      },
      select: { franchiseId: true },
    });
    for (const row of mappings) {
      if (ids.has(row.franchiseId))
        throw new EditorialDraftError("INVALID_INPUT");
      ids.add(row.franchiseId);
    }
  }
}

export async function findCatalogueFranchiseByName(
  database: Pick<Database, "$queryRaw">,
  name: string,
  options: { excludeId?: string; activeOnly?: boolean } = {},
) {
  const [row] = await database.$queryRaw<FranchiseRow[]>`
    SELECT id, name, type FROM franchises
    WHERE catalogue_duplicate_name_key(name) = catalogue_duplicate_name_key(${name})
    AND id <> ${options.excludeId ?? ""}
    AND (NOT ${options.activeOnly ?? false} OR archived_at IS NULL)
    ORDER BY id LIMIT 1`;
  return row;
}

/** Called inside a catalogue write transaction holding the taxonomy lock. */
export async function createManualCatalogueFranchise(
  tx: Pick<Database, "$queryRaw" | "franchise">,
  franchise: Pick<FranchiseRow, "name" | "type">,
) {
  if (await findCatalogueFranchiseByName(tx, franchise.name)) return null;
  return tx.franchise.create({ data: franchise, select: { id: true } });
}

export async function searchCatalogueFranchises(
  database: Database,
  query: string,
) {
  const exact = await findCatalogueFranchiseByName(database, query, {
    activeOnly: true,
  });
  const matches = await database.franchise.findMany({
    where: { archivedAt: null, name: { contains: query, mode: "insensitive" } },
    select: { id: true, name: true, type: true },
    take: 20,
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  return exact
    ? [exact, ...matches.filter(({ id }) => id !== exact.id)].slice(0, 20)
    : matches;
}

export async function discoverFranchiseMembers(
  database: Database,
  document: EditorialDocument,
  key: string,
) {
  const group = values(document.source.franchises).find(
    (row) => providerIdentityKey(row.identity) === key,
  );
  if (!group) throw new EditorialDraftError("INVALID_INPUT");
  const { identity } = group;
  const members =
    identity.provider === "TMDB" && identity.entity === "collection"
      ? await createTmdbAdapter().collectionMembers(identity.id)
      : identity.provider === "IGDB" &&
          (identity.entity === "collection" || identity.entity === "franchise")
        ? await createIgdbAdapter().groupMembers(identity.id, identity.entity)
        : [];
  const siblings = [
    ...new Map(
      members
        .filter((row) => row.id !== document.source.title.identity.id)
        .map((row) => [row.id, row]),
    ).values(),
  ];
  const scoped = providerMappingKey(identity);
  const mapped = await database.franchiseProviderMapping.findUnique({
    where: {
      provider_providerFranchiseId: {
        provider: scoped.provider,
        providerFranchiseId: scoped.providerId,
      },
    },
    select: { franchiseId: true, franchise: { select: { name: true } } },
  });
  const entity = identity.provider === "TMDB" ? "movie" : "game";
  const mappings = await database.titleProviderMapping.findMany({
    where: {
      provider: identity.provider,
      providerId: { in: siblings.map((row) => entity + ":" + row.id) },
    },
    select: {
      providerId: true,
      title: {
        select: {
          deletedAt: true,
          publicationStatus: true,
          franchises: { select: { franchiseId: true } },
        },
      },
    },
  });
  const names = await database.title.findMany({
    where: {
      type: document.source.title.type,
      title: { in: siblings.map((row) => row.name), mode: "insensitive" },
    },
    select: { title: true },
    take: 300,
  });
  const titles = siblings.map((row) => {
    const match = mappings.find(
      (item) => item.providerId === entity + ":" + row.id,
    )?.title;
    const status = match
      ? match.deletedAt
        ? "Soft-deleted"
        : match.franchises.some(
              (link) => link.franchiseId === mapped?.franchiseId,
            )
          ? "Already linked"
          : match.publicationStatus
      : names.some(
            (item) => item.title.toLowerCase() === row.name.toLowerCase(),
          )
        ? "Possible name match"
        : "No provider mapping";
    return { ...row, status };
  });
  const similar = await database.franchise.findMany({
    where: { name: { equals: group.name, mode: "insensitive" } },
    select: { id: true, name: true, type: true },
    take: 10,
  });
  return {
    titles,
    mappedName: mapped?.franchise.name ?? null,
    possibleGroups: similar.filter((row) => row.id !== mapped?.franchiseId),
  };
}
