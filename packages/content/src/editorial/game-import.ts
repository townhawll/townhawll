import { createHash } from "node:crypto";
import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION, hasPermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { Prisma } from "@townhawll/db/runtime-client";

import {
  createCatalogueImportRecord,
  transitionImportOperation,
} from "../repository.ts";
import {
  claimCatalogueProviderIdentities,
  lookupCatalogueProviderMappings,
} from "../provider-identity-repository.ts";
import {
  GameChildError,
  lockGameParent,
  validateGameChild,
  writeGameChild,
} from "../game-child-persistence.ts";
import type {
  GameChildInput,
  GameImportClassification,
} from "../game-child-contracts.ts";
import { databaseErrorCode } from "../errors.ts";
import { requireImportCreation } from "../authorization.ts";
import {
  EditorialDraftError,
  readSavedEditorialDocument,
  type EditorialDocument,
} from "./contracts.ts";
import {
  identityClaims,
  providerDefaults,
} from "./game-import-provider-data.ts";
import {
  canonicalGameClassificationReady,
  matchesGameClassificationEvidence,
  gameImportSuggestion,
  resolveGameParent,
} from "./game-import-classification.ts";

type Tx = Prisma.TransactionClient;
type Row = Prisma.EditorialImportDraftGetPayload<Record<string, never>>;
type Database = typeof import("@townhawll/db").db;
type DraftInput = { id: string; revision: number };

function importedChild(row: Row) {
  if (!row.parentTitleId) return null;
  const parentTitleId = row.parentTitleId;
  if (row.importedGameVersionId)
    return {
      destination: "GAME_VERSION",
      id: row.importedGameVersionId,
      parentTitleId,
    } as const;
  if (row.importedGameEditionId)
    return {
      destination: "GAME_EDITION",
      id: row.importedGameEditionId,
      parentTitleId,
    } as const;
  if (row.importedGameAddOnId)
    return {
      destination: "GAME_ADD_ON",
      id: row.importedGameAddOnId,
      parentTitleId,
    } as const;
  return null;
}

function childData(row: Row, document: EditorialDocument) {
  if (
    !row.parentTitleId ||
    !document.gameChild ||
    row.destination !== document.gameChild.destination
  )
    throw new EditorialDraftError("GAME_PARENT_REQUIRED");
  return { parentTitleId: row.parentTitleId, edits: document.gameChild };
}

async function checkIdentities(tx: Tx, document: EditorialDocument) {
  const matches = await lookupCatalogueProviderMappings(
    tx,
    identityClaims(document).map(({ identity }) => identity),
    { id: true },
  );
  if (matches.length) throw new EditorialDraftError("IMPORT_DUPLICATE");
}

export function createGameDraftOperations(
  db: Database,
  mayEdit: (staff: StaffContext, row: Row) => void,
  json: (
    document: EditorialDocument | { version: 1; discarded: true },
    previous?: Row["data"],
  ) => Prisma.InputJsonValue,
) {
  async function load(tx: Tx, staff: StaffContext, id: string, loaded?: Row) {
    const row =
      loaded ?? (await tx.editorialImportDraft.findUnique({ where: { id } }));
    if (!row || row.id !== id || row.titleType !== "GAME")
      throw new EditorialDraftError("NOT_FOUND");
    mayEdit(staff, row);
    return { row, document: readSavedEditorialDocument(row.data) };
  }
  async function mutate<T>(
    staff: StaffContext,
    input: DraftInput,
    allowReplay: boolean,
    work: (tx: Tx, row: Row, document: EditorialDocument) => Promise<T>,
  ) {
    try {
      requireImportCreation(staff);
      return await db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM editorial_import_drafts WHERE id = ${input.id}::uuid FOR UPDATE`;
          const { row, document } = await load(tx, staff, input.id);
          const result = importedChild(row);
          if (row.importedTitleId || (result && !allowReplay))
            throw new EditorialDraftError("IMPORTED");
          if (!result && row.revision !== input.revision)
            throw new EditorialDraftError("CONFLICT");
          return work(tx, row, document);
        },
        { timeout: 15000 },
      );
    } catch (error) {
      if (databaseErrorCode(error) === "P2002")
        throw new EditorialDraftError("IMPORT_DUPLICATE");
      if (error instanceof GameChildError)
        throw new EditorialDraftError(
          error.code === "INVALID_PARENT"
            ? "GAME_PARENT_REQUIRED"
            : "GAME_CHILD_INVALID",
        );
      throw error;
    }
  }
  async function store(
    tx: Tx,
    staff: StaffContext,
    row: Row,
    requestId: string,
    status: "WORKING" | "READY" | "DISCARDED",
    data: Prisma.EditorialImportDraftUncheckedUpdateInput,
    reason?: string,
  ) {
    const saved = await tx.editorialImportDraft.update({
      where: { id: row.id, revision: row.revision },
      data: {
        ...data,
        status,
        revision: { increment: 1 },
        lastEditorId: staff.userId,
      },
    });
    await appendAuditEvent(tx, {
      actorId: staff.userId,
      actorRoles: [...staff.roles],
      requestId,
      action:
        status === "READY"
          ? "catalogue.draft.ready"
          : status === "DISCARDED"
            ? "catalogue.draft.discarded"
            : "catalogue.draft.saved",
      targetType: "editorialDraft",
      targetId: row.id,
      result: "SUCCESS",
      ...(reason ? { reason } : {}),
      changes: {
        gameImport: {
          destination: saved.destination,
          parentTitleId: saved.parentTitleId,
        },
        revision: { before: row.revision, after: saved.revision },
      },
    });
    return {
      id: saved.id,
      revision: saved.revision,
      status: saved.status,
      destination: saved.destination,
      parentTitleId: saved.parentTitleId,
    };
  }
  return {
    async plan(staff: StaffContext, id: string, loaded?: Row) {
      requireImportCreation(staff);
      const { row, document } = await load(db, staff, id, loaded);
      const [defaults, parent] = await Promise.all([
        providerDefaults(db, document),
        resolveGameParent(db, document),
      ]);
      const platformIds = [
        ...new Set([
          ...defaults.platforms.map(({ platformId }) => platformId),
          ...(document.gameChild?.destination === "GAME_VERSION"
            ? (document.gameChild.platforms ?? []).map(
                ({ platformId }) => platformId,
              )
            : []),
        ]),
      ];
      const platforms = platformIds.length
        ? await db.platform.findMany({
            where: { id: { in: platformIds } },
            select: { id: true, name: true },
          })
        : [];
      return {
        id,
        revision: row.revision,
        status: row.status,
        destination: row.destination,
        canonicalReady: canonicalGameClassificationReady(document),
        canonicalClassification: document.gameClassification ?? null,
        importedTitleId: row.importedTitleId,
        parentTitleId: row.parentTitleId,
        edits: document.gameChild ?? null,
        result: importedChild(row),
        suggestion: gameImportSuggestion(document),
        parent,
        defaults,
        platformNames: Object.fromEntries(
          platforms.map(({ id: platformId, name }) => [platformId, name]),
        ),
        steam: document.gameSupplement
          ? {
              identity: document.gameSupplement.identity,
              appType: document.gameSupplement.appType,
              sourceAppType: document.gameSupplement.sourceAppType,
            }
          : null,
        identities: identityClaims(document).map(({ identity }) => identity),
      };
    },
    classify(
      staff: StaffContext,
      input: DraftInput & {
        classification: GameImportClassification;
        reason?: string | undefined;
      },
      requestId: string,
    ) {
      return mutate(staff, input, false, async (tx, row, document) => {
        const { classification, reason } = input;
        const suggestion = gameImportSuggestion(document);
        if (!suggestion?.supported)
          throw new EditorialDraftError(
            suggestion?.reason === "UNOFFICIAL_MOD"
              ? "GAME_MOD_UNSUPPORTED"
              : "GAME_BUNDLE_UNSUPPORTED",
          );
        if (
          classification.destination === "TITLE" &&
          !suggestion.choices.includes("TITLE")
        )
          throw new EditorialDraftError("GAME_CLASSIFICATION_REQUIRED");
        const parent =
          classification.destination === "TITLE"
            ? null
            : await resolveGameParent(tx, document);
        const suggestedId =
          parent?.status === "RESOLVED" ? parent.candidates[0]?.id : undefined;
        const explicitId =
          classification.destination === "TITLE"
            ? undefined
            : classification.parentTitleId;
        const parentTitleId = parent ? (explicitId ?? suggestedId) : null;
        if (parent && !parentTitleId)
          throw new EditorialDraftError("GAME_PARENT_REQUIRED");
        if (
          suggestion.state === "NEEDS_REVIEW" ||
          !matchesGameClassificationEvidence(document, classification) ||
          (parent && parentTitleId !== suggestedId)
        ) {
          if (!hasPermission(staff.roles, PERMISSION.CONTENT_OVERRIDE))
            throw new EditorialDraftError("FORBIDDEN");
          if (!reason) throw new EditorialDraftError("INVALID_INPUT");
        }
        await checkIdentities(tx, document);
        delete document.gameClassification;
        delete document.gameChild;
        if (classification.destination === "TITLE") {
          document.gameClassification = classification;
          document.edits.changes.gameMetadata = {
            ...document.edits.changes.gameMetadata,
            gameType: classification.kind,
          };
        } else {
          const { parentTitleId: _parentTitleId, ...edits } = classification;
          if (!parentTitleId)
            throw new EditorialDraftError("GAME_PARENT_REQUIRED");
          await lockGameParent(tx, parentTitleId);
          await validateGameChild(tx, parentTitleId, edits);
          document.gameChild = edits;
        }
        return store(
          tx,
          staff,
          row,
          requestId,
          "WORKING",
          {
            destination: classification.destination,
            parentTitleId: parentTitleId ?? null,
            data: json(document, row.data),
          },
          reason,
        );
      });
    },
    save(
      staff: StaffContext,
      input: DraftInput & { edits: GameChildInput },
      requestId: string,
    ) {
      return mutate(staff, input, false, async (tx, row, document) => {
        const { parentTitleId } = childData(row, document);
        if (input.edits.destination !== row.destination)
          throw new EditorialDraftError("INVALID_INPUT");
        await lockGameParent(tx, parentTitleId);
        await validateGameChild(tx, parentTitleId, input.edits);
        document.gameChild = input.edits;
        return store(tx, staff, row, requestId, "WORKING", {
          data: json(document, row.data),
        });
      });
    },
    review(staff: StaffContext, input: DraftInput, requestId: string) {
      return mutate(staff, input, false, async (tx, row, document) => {
        const { parentTitleId, edits } = childData(row, document);
        await lockGameParent(tx, parentTitleId);
        await validateGameChild(tx, parentTitleId, edits);
        await checkIdentities(tx, document);
        return store(tx, staff, row, requestId, "READY", {});
      });
    },
    discard(staff: StaffContext, input: DraftInput, requestId: string) {
      return mutate(staff, input, false, (tx, row, document) => {
        childData(row, document);
        return store(tx, staff, row, requestId, "DISCARDED", {
          discardedAt: new Date(),
          data: json({ version: 1, discarded: true }),
        });
      });
    },
    submit(staff: StaffContext, input: DraftInput, requestId: string) {
      return mutate(staff, input, true, async (tx, row, document) => {
        const existing = importedChild(row);
        if (existing) return existing;
        if (row.status !== "READY") throw new EditorialDraftError("NOT_READY");
        const { parentTitleId, edits } = childData(row, document);
        const suggestion = gameImportSuggestion(document);
        if (!suggestion?.supported)
          throw new EditorialDraftError(
            suggestion?.reason === "UNOFFICIAL_MOD"
              ? "GAME_MOD_UNSUPPORTED"
              : "GAME_BUNDLE_UNSUPPORTED",
          );
        await lockGameParent(tx, parentTitleId);
        await checkIdentities(tx, document);
        const { destination } = edits;
        const operation = await createCatalogueImportRecord(
          tx,
          staff,
          {
            provider: row.provider,
            providerEntity: row.providerEntity,
            providerExternalId: row.providerExternalId,
            titleType: "GAME",
            destination,
            parentTitleId,
            idempotencyKey: `editorial-${row.id}-${row.revision}`,
            requestHash: createHash("sha256")
              .update(
                JSON.stringify({
                  parentTitleId,
                  edits,
                  revision: row.revision,
                }),
              )
              .digest("hex"),
          },
          requestId,
        );
        const running = await transitionImportOperation(
          tx,
          staff,
          {
            operationId: operation.id,
            expectedVersion: operation.version,
            status: "RUNNING",
          },
          requestId,
          { destination },
        );
        const result = await writeGameChild(tx, parentTitleId, edits);
        await claimCatalogueProviderIdentities(
          tx,
          { kind: result.destination, id: result.id },
          identityClaims(document),
        );
        await transitionImportOperation(
          tx,
          staff,
          {
            operationId: operation.id,
            expectedVersion: running.version,
            status: "SUCCEEDED",
          },
          requestId,
          { destination, result },
        );
        await tx.editorialImportDraft.update({
          where: { id: row.id, revision: row.revision },
          data: {
            revision: { increment: 1 },
            lastEditorId: staff.userId,
            ...(destination === "GAME_VERSION"
              ? { importedGameVersionId: result.id }
              : destination === "GAME_EDITION"
                ? { importedGameEditionId: result.id }
                : { importedGameAddOnId: result.id }),
          },
        });
        await appendAuditEvent(tx, {
          actorId: staff.userId,
          actorRoles: [...staff.roles],
          requestId,
          action: "catalogue.draft.imported",
          targetType: "editorialDraft",
          targetId: row.id,
          result: "SUCCESS",
          changes: {
            gameImport: {
              destination: result.destination,
              parentTitleId,
              resultId: result.id,
            },
          },
        });
        return result;
      });
    },
  };
}
