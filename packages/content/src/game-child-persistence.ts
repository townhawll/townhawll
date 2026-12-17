import { Prisma } from "@townhawll/db/runtime-client";
import type {
  GameChildInput,
  GameChildReference,
} from "./game-child-contracts.ts";
import { publicCatalogueVisibility } from "./public-catalogue-policy.ts";

type Tx = Prisma.TransactionClient;
export const availableGameContent = {
  deletedAt: null,
  publicationStatus: {
    in: ["DRAFT", "PUBLISHED"] as ("DRAFT" | "PUBLISHED")[],
  },
};

export function expansionMembership(
  parentTitleId: string,
): Prisma.TitleWhereInput {
  return {
    type: "GAME",
    game: { gameType: { in: ["EXPANSION", "STANDALONE_EXPANSION"] } },
    outgoingRelations: {
      some: {
        targetTitleId: parentTitleId,
        type: { in: ["EXPANSION", "STANDALONE_EXPANSION"] },
      },
    },
  };
}
export class GameChildError extends Error {
  override name = "GameChildError";
  constructor(
    readonly code:
      | "INVALID_INPUT"
      | "INVALID_PARENT"
      | "INVALID_MEMBERSHIP"
      | "NOT_FOUND"
      | "CONFLICT"
      | "INVALID_TRANSITION"
      | "FORBIDDEN",
  ) {
    super(code);
  }
}

export async function lockGameParent(tx: Tx, id: string, publishing = false) {
  await tx.$queryRaw`SELECT id FROM titles WHERE id = ${id} FOR UPDATE`;
  const parent = await tx.title.findFirst({
    where: {
      id,
      type: "GAME",
      game: { isNot: null },
      deletedAt: null,
      ...(publishing
        ? publicCatalogueVisibility
        : { publicationStatus: { in: ["DRAFT", "PUBLISHED"] } }),
    },
    select: { id: true },
  });
  if (!parent) throw new GameChildError("INVALID_PARENT");
}

export async function validateGameChild(
  tx: Tx,
  parentTitleId: string,
  input: GameChildInput,
  publishing = false,
) {
  const visible = publishing ? publicCatalogueVisibility : availableGameContent;
  let platformIds: string[] = [];
  if (input.destination === "GAME_VERSION") {
    platformIds = input.platforms?.map(({ platformId }) => platformId) ?? [];
    const requirements = input.requirements ?? [];
    if (
      new Set(platformIds).size !== platformIds.length ||
      new Set(requirements.map(({ platform, tier }) => `${platform}:${tier}`))
        .size !== requirements.length ||
      requirements.some(
        ({ os, cpu, gpu, ramMb, storageMb, directX, additionalNotes }) =>
          ![os, cpu, gpu, directX, additionalNotes].some(Boolean) &&
          ramMb === null &&
          storageMb === null,
      )
    )
      throw new GameChildError("INVALID_INPUT");
  }
  if (input.destination === "GAME_EDITION") {
    platformIds = input.platformIds ?? [];
    const expansionIds = input.expansionIds ?? [];
    const addOnIds = input.addOnIds ?? [];
    if (
      input.versionId &&
      !(await tx.gameVersion.count({
        where: { id: input.versionId, parentTitleId, ...visible },
      }))
    )
      throw new GameChildError("INVALID_MEMBERSHIP");
    if (
      addOnIds.length &&
      (await tx.gameAddOn.count({
        where: { id: { in: addOnIds }, parentTitleId, ...visible },
      })) !== addOnIds.length
    )
      throw new GameChildError("INVALID_MEMBERSHIP");
    if (expansionIds.length) {
      await tx.$queryRaw`SELECT id FROM titles WHERE id IN (${Prisma.join(expansionIds)}) ORDER BY id FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM title_relations WHERE target_title_id = ${parentTitleId}
        AND source_title_id IN (${Prisma.join(expansionIds)}) AND type IN ('EXPANSION', 'STANDALONE_EXPANSION') ORDER BY id FOR SHARE`;
      if (
        (await tx.title.count({
          where: {
            id: { in: expansionIds },
            ...visible,
            ...expansionMembership(parentTitleId),
          },
        })) !== expansionIds.length
      )
        throw new GameChildError("INVALID_MEMBERSHIP");
    }
  }
  if (
    platformIds.length &&
    (await tx.platform.count({ where: { id: { in: platformIds } } })) !==
      platformIds.length
  )
    throw new GameChildError("INVALID_INPUT");
}

function releaseColumns(release: GameChildInput["release"]) {
  return {
    releaseDate:
      release?.precision === "DAY"
        ? new Date(`${release.date}T00:00:00Z`)
        : null,
    partialReleaseDate:
      release && release.precision !== "DAY" ? release : Prisma.DbNull,
  };
}

export async function writeGameChild(
  tx: Tx,
  parentTitleId: string,
  input: GameChildInput,
  existing?: { id: string; updatedAt: Date },
) {
  await validateGameChild(tx, parentTitleId, input);
  const id = existing?.id;
  const common = {
    name: input.name,
    description: input.description ?? null,
    ...releaseColumns(input.release),
    ...(existing && {
      updatedAt: new Date(
        Math.max(Date.now(), existing.updatedAt.getTime() + 1),
      ),
    }),
  };
  const reviewStatus = "NEEDS_REVIEW" as const;
  const publicationStatus = "DRAFT" as const;
  switch (input.destination) {
    case "GAME_VERSION": {
      const data = {
        ...common,
        kind: input.kind,
        reviewStatus,
        publicationStatus,
      };
      const row = id
        ? await tx.gameVersion.update({ where: { id }, data })
        : await tx.gameVersion.create({ data: { ...data, parentTitleId } });
      await tx.gamePlatform.deleteMany({ where: { versionId: row.id } });
      await tx.gameSystemRequirement.deleteMany({
        where: { versionId: row.id },
      });
      if (input.platforms?.length)
        await tx.gamePlatform.createMany({
          data: input.platforms.map(
            ({ platformId, release, releaseStatus }) => ({
              versionId: row.id,
              platformId,
              releaseStatus,
              ...releaseColumns(release),
            }),
          ),
        });
      if (input.requirements?.length)
        await tx.gameSystemRequirement.createMany({
          data: input.requirements.map((item) => ({
            ...item,
            versionId: row.id,
          })),
        });
      return { destination: input.destination, id: row.id, parentTitleId };
    }
    case "GAME_EDITION": {
      const data = {
        ...common,
        versionId: input.versionId ?? null,
        reviewStatus,
        publicationStatus,
      };
      const row = id
        ? await tx.gameEdition.update({ where: { id }, data })
        : await tx.gameEdition.create({ data: { ...data, parentTitleId } });
      await tx.gameEditionPlatform.deleteMany({ where: { editionId: row.id } });
      await tx.editionExpansion.deleteMany({ where: { editionId: row.id } });
      await tx.editionAddOn.deleteMany({ where: { editionId: row.id } });
      if (input.platformIds?.length)
        await tx.gameEditionPlatform.createMany({
          data: input.platformIds.map((platformId) => ({
            editionId: row.id,
            platformId,
          })),
        });
      if (input.expansionIds?.length)
        await tx.editionExpansion.createMany({
          data: input.expansionIds.map((expansionTitleId) => ({
            editionId: row.id,
            expansionTitleId,
          })),
        });
      if (input.addOnIds?.length)
        await tx.editionAddOn.createMany({
          data: input.addOnIds.map((addOnId) => ({
            editionId: row.id,
            addOnId,
            parentTitleId,
          })),
        });
      return { destination: input.destination, id: row.id, parentTitleId };
    }
    case "GAME_ADD_ON": {
      const data = {
        ...common,
        kind: input.kind,
        reviewStatus,
        publicationStatus,
      };
      const row = id
        ? await tx.gameAddOn.update({ where: { id }, data })
        : await tx.gameAddOn.create({ data: { ...data, parentTitleId } });
      return { destination: input.destination, id: row.id, parentTitleId };
    }
  }
}

const ownership = {
  providerMappings: { orderBy: [{ provider: "asc" }, { providerId: "asc" }] },
  editorialImport: { select: { id: true } },
  importOperations: {
    where: { status: "SUCCEEDED" },
    select: { id: true },
    orderBy: { createdAt: "desc" },
    take: 20,
  },
} satisfies Prisma.GameVersionInclude &
  Prisma.GameEditionInclude &
  Prisma.GameAddOnInclude;
export async function readGameChild(
  tx: Tx,
  parentTitleId: string,
  { destination, id }: GameChildReference,
) {
  const where = { id, parentTitleId };
  switch (destination) {
    case "GAME_VERSION": {
      const row = await tx.gameVersion.findUnique({
        where,
        include: {
          ...ownership,
          platforms: { include: { platform: true } },
          requirements: true,
        },
      });
      return row && { destination, ...row };
    }
    case "GAME_EDITION": {
      const row = await tx.gameEdition.findUnique({
        where,
        include: {
          ...ownership,
          platforms: { include: { platform: true } },
          expansions: {
            include: { expansion: { select: { id: true, title: true } } },
          },
          addOns: { include: { addOn: { select: { id: true, name: true } } } },
        },
      });
      return row && { destination, ...row };
    }
    case "GAME_ADD_ON": {
      const row = await tx.gameAddOn.findUnique({ where, include: ownership });
      return row && { destination, ...row };
    }
  }
}
