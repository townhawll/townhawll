import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { createLogger } from "@townhawll/observability";
import {
  createObjectKey,
  getPrivateStorage,
  StorageValidationError,
  type PrivateObjectStorage,
} from "@townhawll/storage";
import { validateImageBytes } from "@townhawll/storage/validation";

import {
  getCollection,
  requireOwnedCollection,
  withCollectionOwner,
  type CollectionSession,
} from "./collections.ts";
import { canonicalIdSchema } from "./contracts.ts";

export const collectionCoverMaxBytes = 5 * 1024 * 1024;
const maxPixels = 16_000_000;
const logger = createLogger("content.collections");

export interface CollectionCoverUpload {
  collectionId: string;
  bytes: Uint8Array;
  claimedContentType?: string;
}

export class CollectionCoverConflictError extends Error {
  override name = "CollectionCoverConflictError";
  constructor() {
    super("The collection cover changed. Refresh and try again.");
  }
}

async function prepareCover(input: CollectionCoverUpload) {
  const { bytes } = validateImageBytes({
    ...input,
    maxBytes: collectionCoverMaxBytes,
  });
  const { default: sharp } = await import("sharp");
  try {
    const image = sharp(bytes, {
      limitInputPixels: maxPixels,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    const { width, height } = metadata.autoOrient;
    if (
      !["jpeg", "png", "webp"].includes(metadata.format) ||
      width < 320 ||
      height < 180 ||
      width * height > maxPixels ||
      (metadata.pages ?? 1) !== 1
    )
      throw new Error("Unsupported collection cover.");

    return await image
      .autoOrient()
      .resize(1280, 720, { fit: "cover" })
      .toColourspace("srgb")
      .webp({ quality: 82 })
      .timeout({ seconds: 10 })
      .toBuffer();
  } catch {
    throw new StorageValidationError(
      "Choose a non-animated JPEG, PNG, or WebP image at least 320Ãƒâ€”180 pixels and up to 16 megapixels.",
      "INVALID_FILE",
    );
  }
}

function coverPrefix(id: string) {
  return `private/collections/${id}/cover`;
}

function coverVersion(id: string, key: string | null) {
  const prefix = `${coverPrefix(id)}/`;
  if (!key?.startsWith(prefix)) return null;
  const file = key.slice(prefix.length);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/.test(
    file,
  )
    ? file.slice(0, -5)
    : null;
}

export function getCollectionCoverUrl(collection: {
  id: string;
  coverObjectKey: string | null;
}) {
  const { id, coverObjectKey } = collection;
  const version = coverVersion(id, coverObjectKey);
  return version
    ? `/api/collections/${encodeURIComponent(id)}/cover?v=${version}`
    : null;
}

async function removeDetachedCover(
  db: Pick<PrismaClient, "collection">,
  storage: PrivateObjectStorage,
  id: string,
  key: string | null,
) {
  if (key === null || !coverVersion(id, key)) return false;
  try {
    // Only server-generated, never-reused keys may be deleted. Include
    // soft-deleted collections in the reference check.
    if (await db.collection.count({ where: { coverObjectKey: key } }))
      return false;
    await storage.deleteObject(key);
    return false;
  } catch {
    logger.warn({ event: "collection_cover_cleanup_failed", collectionId: id });
    return true;
  }
}

type CoverAccess = <T>(
  id: string,
  work: (
    tx: Prisma.TransactionClient,
    row: { coverObjectKey: string | null },
  ) => Promise<T>,
) => Promise<T>;
type CoverAudit = (
  tx: Prisma.TransactionClient,
  id: string,
  hasCover: boolean,
) => Promise<unknown>;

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
    db,
    ownerCoverAccess(db, session),
    input,
    storage,
  );
}

export async function replaceManagedCollectionCover(
  db: PrismaClient,
  access: CoverAccess,
  input: CollectionCoverUpload,
  storage?: PrivateObjectStorage,
  audit?: CoverAudit,
) {
  const id = canonicalIdSchema.parse(input.collectionId);
  const previous = await access(id, (_tx, row) => Promise.resolve(row));
  const body = await prepareCover(input);
  const resolved = storage ?? (await getPrivateStorage());
  const key = createObjectKey({ prefix: coverPrefix(id), extension: "webp" });
  await resolved.uploadObject({
    key,
    body,
    contentType: "image/webp",
    cacheControl: "private, no-store",
  });

  // Compare-and-swap outside the upload. If the commit outcome is uncertain,
  // retain the new object so a persisted reference cannot become broken.
  const updated = await access(id, async (tx, row) => {
    if (row.coverObjectKey !== previous.coverObjectKey) return false;
    await tx.collection.update({
      where: { id },
      data: { coverObjectKey: key },
    });
    await audit?.(tx, id, true);
    return true;
  });
  if (!updated) {
    await removeDetachedCover(db, resolved, id, key);
    throw new CollectionCoverConflictError();
  }
  const cleanupFailed = await removeDetachedCover(
    db,
    resolved,
    id,
    previous.coverObjectKey,
  );
  return {
    coverUrl: getCollectionCoverUrl({ id, coverObjectKey: key })!,
    cleanupFailed,
  };
}

export function removeCollectionCover(
  db: PrismaClient,
  session: CollectionSession,
  collectionId: string,
  storage?: PrivateObjectStorage,
) {
  return removeManagedCollectionCover(
    db,
    ownerCoverAccess(db, session),
    collectionId,
    storage,
  );
}

export async function removeManagedCollectionCover(
  db: PrismaClient,
  access: CoverAccess,
  collectionId: string,
  storage?: PrivateObjectStorage,
  audit?: CoverAudit,
) {
  const id = canonicalIdSchema.parse(collectionId);
  const key = await access(id, async (tx, { coverObjectKey }) => {
    if (!coverObjectKey) return null;
    await tx.collection.update({
      where: { id },
      data: { coverObjectKey: null },
    });
    await audit?.(tx, id, false);
    return coverObjectKey;
  });
  if (key === null)
    return { removed: false, coverUrl: null, cleanupFailed: false };
  let cleanupFailed: boolean;
  try {
    cleanupFailed = await removeDetachedCover(
      db,
      storage ?? (await getPrivateStorage()),
      id,
      key,
    );
  } catch {
    logger.warn({ event: "collection_cover_cleanup_failed", collectionId: id });
    cleanupFailed = true;
  }
  return { removed: true, coverUrl: null, cleanupFailed };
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
  if (!row?.coverObjectKey || !coverVersion(row.id, row.coverObjectKey))
    return null;
  const object = await (storage ?? (await getPrivateStorage())).readObject(
    row.coverObjectKey,
  );
  return object?.contentType === "image/webp" ? object : null;
}
