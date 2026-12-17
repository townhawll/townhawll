import type { Prisma } from "@townhawll/db/runtime-client";
import {
  providerMappingKey,
  type ProviderIdentity,
} from "@townhawll/integrations/identity";

type ProviderOwner =
  | { kind: "TITLE"; id: string }
  | { kind: "GAME_VERSION" | "GAME_EDITION" | "GAME_ADD_ON"; id: string };

type Claim = {
  identity: ProviderIdentity;
  sourceUrl?: string | null;
  providerPopularity?: number | null;
  fetchedAt?: Date;
  sourceUpdatedAt?: Date | null;
};

const ownerColumn = {
  TITLE: "titleId",
  GAME_VERSION: "gameVersionId",
  GAME_EDITION: "gameEditionId",
  GAME_ADD_ON: "gameAddOnId",
} as const;

/** Exact lookup includes every owner type, even when the owner is archived. */
export function lookupCatalogueProviderMappings<
  Select extends Prisma.TitleProviderMappingSelect,
>(
  db: Pick<Prisma.TransactionClient, "titleProviderMapping">,
  identities: readonly ProviderIdentity[],
  select: Select,
) {
  return db.titleProviderMapping.findMany({
    where: { OR: identities.map(providerMappingKey) },
    select,
    orderBy: [{ provider: "asc" }, { providerId: "asc" }],
  });
}

/** Claim in the transaction that creates the owner. The shared unique index arbitrates concurrent claims. */
export async function claimCatalogueProviderIdentities(
  tx: Prisma.TransactionClient,
  owner: ProviderOwner,
  claims: readonly Claim[],
) {
  if (!claims.length) return;
  await tx.titleProviderMapping.createMany({
    data: claims.map(({ identity, ...metadata }) => ({
      ...providerMappingKey(identity),
      ...metadata,
      [ownerColumn[owner.kind]]: owner.id,
    })),
  });
}
