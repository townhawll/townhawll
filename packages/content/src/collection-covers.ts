import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import type { PrivateObjectStorage } from "@townhawll/storage";
import {
  coverMaxBytes,
  managedCoverUrl,
  readManagedCover,
  readCoverProgress,
  removeManagedCover,
  replaceManagedCover,
  type CoverAccess,
  type CoverAudit,
  type CoverImage,
  type CoverRow,
} from "./managed-covers.ts";

import {
  getCollection,
  requireOwnedCollection,
  withCollectionOwner,
  type CollectionSession,
} from "./collections.ts";
import { canonicalIdSchema } from "./contracts.ts";

export const collectionCoverMaxBytes = coverMaxBytes;

export interface CollectionCoverUpload extends CoverImage {
  collectionId: string;
}

export class CollectionCoverConflictError extends Error {
  override name = "CollectionCoverConflictError";
  constructor() {
    super("The collection cover changed. Refresh and try again.");
  }
}

export function getCollectionCoverUrl(collection: CoverRow) {
  return managedCoverUrl("collections", collection);
}

function collectionTarget(access: CoverAccess) {
  return {
    scope: "collections" as const,
    access,
    write: (tx: Prisma.TransactionClient, id: string, key: string | null) =>
      tx.collection.update({ where: { id }, data: { coverObjectKey: key } }),
  };
}

function ownerCoverAccess(
  db: PrismaClient,
  session: CollectionSession,
): CoverAccess {
  return (id, work) =>
    withCollectionOwner(db, session, async (tx, ownerId) =>
      work(tx, await requireOwnedCollection(tx, id, ownerId)),
    );
}

export function replaceCollectionCover(
  db: PrismaClient,
  session: CollectionSession,
  input: CollectionCoverUpload,
  storage?: PrivateObjectStorage,
) {
  return replaceManagedCollectionCover(
    ownerCoverAccess(db, session),
    input,
    storage,
  );
}

export async function replaceManagedCollectionCover(
  access: CoverAccess,
  input: CollectionCoverUpload,
  storage?: PrivateObjectStorage,
  audit?: CoverAudit,
) {
  return replaceManagedCover(
    collectionTarget(access),
    canonicalIdSchema.parse(input.collectionId),
    input,
    storage,
    audit,
  );
}

export function removeCollectionCover(
  db: PrismaClient,
  session: CollectionSession,
  collectionId: string,
  cancelOnly = false,
) {
  return removeManagedCollectionCover(
    ownerCoverAccess(db, session),
    collectionId,
    undefined,
    cancelOnly,
  );
}

export async function removeManagedCollectionCover(
  access: CoverAccess,
  collectionId: string,
  audit?: CoverAudit,
  cancelOnly = false,
) {
  return removeManagedCover(
    collectionTarget(access),
    canonicalIdSchema.parse(collectionId),
    audit,
    cancelOnly,
  );
}

export function readCollectionCoverProgress(
  db: PrismaClient,
  session: CollectionSession,
  rawId: string,
) {
  return readCoverProgress(
    "collections",
    canonicalIdSchema.parse(rawId),
    ownerCoverAccess(db, session),
  );
}

export async function readCollectionCover(
  db: Pick<PrismaClient, "collection">,
  collectionId: string,
  session: CollectionSession = null,
  storage?: PrivateObjectStorage,
) {
  const parsed = canonicalIdSchema.safeParse(collectionId);
  if (!parsed.success) return null;
  const row = await getCollection(db, { id: parsed.data }, session);
  return readStoredCollectionCover(row, storage);
}

export async function readStoredCollectionCover(
  row: { id: string; coverObjectKey: string | null } | null,
  storage?: PrivateObjectStorage,
) {
  return readManagedCover("collections", row, storage);
}
