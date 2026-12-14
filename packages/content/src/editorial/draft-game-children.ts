import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION, hasPermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { Prisma } from "@townhawll/db/runtime-client";
import {
  providerIdentityKey,
  type ProviderIdentity,
} from "@townhawll/integrations/identity";
import type {
  DraftGameChild,
  RelatedGameCandidate,
} from "../game-child-contracts.ts";
import {
  GameChildError,
  availableGameContent,
  validateGameChild,
  writeGameChild,
} from "../game-child-persistence.ts";
import {
  claimCatalogueProviderIdentities,
  lookupCatalogueProviderMappings,
} from "../provider-identity-repository.ts";
import { EditorialDraftError, type EditorialDocument } from "./contracts.ts";
import { materializeEditorial } from "./document.ts";
import { gameProviderProvenance } from "./game-import-provider-data.ts";

type Tx = Prisma.TransactionClient;

export async function eligibleDraftExpansions(
  tx: Tx,
  document: EditorialDocument,
) {
  const candidate = materializeEditorial(document);
  if (!("game" in candidate) || candidate.game.relationships.state !== "known")
    return [];
  const parent = new Set(
    gameProviderProvenance(document).map(({ identity }) =>
      providerIdentityKey(identity),
    ),
  );
  const sources = candidate.game.relationships.value
    .filter(
      (link) =>
        parent.has(providerIdentityKey(link.targetIdentity)) &&
        ["EXPANSION", "STANDALONE_EXPANSION"].includes(link.type),
    )
    .map(({ sourceIdentity }) => sourceIdentity);
  if (!sources.length) return [];
  const mappings = await lookupCatalogueProviderMappings(tx, sources, {
    title: {
      select: {
        id: true,
        title: true,
        deletedAt: true,
        publicationStatus: true,
        game: { select: { gameType: true } },
      },
    },
  });
  const matches = new Map<string, { id: string; name: string }>();
  for (const { title } of mappings)
    if (
      title?.game &&
      title.deletedAt === null &&
      availableGameContent.publicationStatus.in.some(
        (status) => status === title.publicationStatus,
      ) &&
      (title.game.gameType === "EXPANSION" ||
        title.game.gameType === "STANDALONE_EXPANSION")
    )
      matches.set(title.id, { id: title.id, name: title.title });
  return [...matches.values()];
}

export async function validateDraftGameChildren(
  tx: Tx,
  staff: StaffContext,
  document: EditorialDocument,
) {
  const children = document.edits.gameChildren ?? [];
  if (!children.length) return;
  if (document.source.title.type !== "GAME" || document.gameChild)
    throw new EditorialDraftError("GAME_CHILD_INVALID");
  const local = new Map(
    children.map((row) => [row.localId, row.content.destination]),
  );
  if (local.size !== children.length)
    throw new EditorialDraftError("GAME_CHILD_REFERENCE_INVALID");
  const seeds = new Map(
    document.relatedGameCandidates?.map((seed) => [seed.id, seed]),
  );
  const usedCandidates = new Set<string>();
  const identities = new Map<string, ProviderIdentity>();
  const parent = new Set(
    gameProviderProvenance(document).map(({ identity }) =>
      providerIdentityKey(identity),
    ),
  );
  for (const child of children) {
    if (child.candidateId) {
      const seed = seeds.get(child.candidateId);
      if (
        !seed ||
        usedCandidates.has(seed.id) ||
        !seed.destinations.includes(child.content.destination)
      )
        throw new EditorialDraftError("GAME_CHILD_INVALID");
      if (seed.requiresClassification && !child.classificationReason)
        throw new EditorialDraftError("GAME_CLASSIFICATION_REQUIRED");
      if (
        seed.requiresClassification &&
        !hasPermission(staff.roles, PERMISSION.CONTENT_OVERRIDE)
      )
        throw new EditorialDraftError("FORBIDDEN");
      usedCandidates.add(seed.id);
      for (const { identity } of seed.claims) {
        const key = providerIdentityKey(identity);
        if (identities.has(key) || parent.has(key))
          throw new EditorialDraftError("IMPORT_DUPLICATE");
        identities.set(key, identity);
      }
    }
    if (child.content.destination === "GAME_EDITION") {
      if (
        child.content.versionId ||
        child.content.addOnIds?.length ||
        (child.versionLocalId &&
          local.get(child.versionLocalId) !== "GAME_VERSION") ||
        new Set(child.addOnLocalIds).size !== child.addOnLocalIds.length ||
        child.addOnLocalIds.some((id) => local.get(id) !== "GAME_ADD_ON")
      )
        throw new EditorialDraftError("GAME_CHILD_REFERENCE_INVALID");
    } else if (child.versionLocalId || child.addOnLocalIds.length) {
      throw new EditorialDraftError("GAME_CHILD_REFERENCE_INVALID");
    }
  }
  if (
    identities.size &&
    (
      await lookupCatalogueProviderMappings(tx, [...identities.values()], {
        id: true,
      })
    ).length
  )
    throw new EditorialDraftError("IMPORT_DUPLICATE");
  const expansions = children.flatMap(({ content }) =>
    content.destination === "GAME_EDITION" ? (content.expansionIds ?? []) : [],
  );
  if (expansions.length) {
    const eligible = new Set(
      (await eligibleDraftExpansions(tx, document)).map(({ id }) => id),
    );
    if (expansions.some((id) => !eligible.has(id)))
      throw new EditorialDraftError("GAME_CHILD_REFERENCE_INVALID");
  }
  try {
    for (const { content } of children)
      await validateGameChild(
        tx,
        "",
        content.destination === "GAME_EDITION"
          ? { ...content, expansionIds: [] }
          : content,
      );
  } catch (error) {
    if (error instanceof GameChildError)
      throw new EditorialDraftError("GAME_CHILD_INVALID");
    throw error;
  }
}

export function mergeRelatedGameCandidates(
  previous: readonly RelatedGameCandidate[],
  fresh: readonly RelatedGameCandidate[],
  selected: readonly DraftGameChild[],
  independentIds: ReadonlySet<string>,
) {
  const merged = new Map(
    previous
      .filter(({ id }) => !independentIds.has(id))
      .map((seed) => [seed.id, seed]),
  );
  for (const seed of fresh) merged.set(seed.id, seed);
  const keep = new Set(
    selected.flatMap(({ candidateId }) => (candidateId ? [candidateId] : [])),
  );
  return [
    ...[...merged.values()].filter(({ id }) => keep.has(id)),
    ...[...merged.values()].filter(({ id }) => !keep.has(id)).reverse(),
  ].slice(0, 48);
}

export async function persistDraftGameChildren(
  tx: Tx,
  staff: StaffContext,
  document: EditorialDocument,
  parentTitleId: string,
  draftId: string,
  requestId: string,
) {
  const selected = document.edits.gameChildren ?? [];
  if (!selected.length) return;
  const localIds = new Map<string, string>();
  const seeds = new Map(
    document.relatedGameCandidates?.map((seed) => [seed.id, seed]),
  );
  async function create(child: DraftGameChild) {
    const { content } = child;
    const reference = (key: string) => {
      const id = localIds.get(key);
      if (!id) throw new EditorialDraftError("GAME_CHILD_REFERENCE_INVALID");
      return id;
    };
    try {
      const result = await writeGameChild(
        tx,
        parentTitleId,
        content.destination === "GAME_EDITION"
          ? {
              ...content,
              versionId: child.versionLocalId
                ? reference(child.versionLocalId)
                : null,
              addOnIds: child.addOnLocalIds.map(reference),
            }
          : content,
      );
      localIds.set(child.localId, result.id);
      const seed = child.candidateId ? seeds.get(child.candidateId) : undefined;
      if (seed)
        await claimCatalogueProviderIdentities(
          tx,
          { kind: result.destination, id: result.id },
          seed.claims.map(
            ({ identity, sourceUrl, fetchedAt, sourceUpdatedAt }) => ({
              identity,
              sourceUrl,
              fetchedAt: new Date(fetchedAt),
              sourceUpdatedAt: sourceUpdatedAt
                ? new Date(sourceUpdatedAt)
                : null,
            }),
          ),
        );
      await appendAuditEvent(tx, {
        actorId: staff.userId,
        actorRoles: [...staff.roles],
        requestId,
        action: "catalogue.game_child.imported",
        targetType: "gameChild",
        targetId: result.id,
        result: "SUCCESS",
        ...(child.classificationReason && {
          reason: child.classificationReason,
        }),
        changes: {
          gameImport: {
            destination: result.destination,
            parentTitleId,
            resultId: result.id,
            draftId,
          },
        },
      });
    } catch (error) {
      if (error instanceof GameChildError)
        throw new EditorialDraftError("GAME_CHILD_INVALID");
      throw error;
    }
  }
  for (const child of selected)
    if (child.content.destination !== "GAME_EDITION") await create(child);
  for (const child of selected)
    if (child.content.destination === "GAME_EDITION") await create(child);
}
