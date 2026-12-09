import { createHash } from "node:crypto";

import { StorageValidationError } from "./errors.ts";

export type CatalogueMediaIdentity = Readonly<{
  ownerType: "TITLE" | "SEASON" | "PERSON";
  ownerId: string;
  mediaAssetId: string;
  mediaAssetVersionId: string;
}>;

const categories = {
  TITLE: "titles",
  SEASON: "seasons",
  PERSON: "people",
} as const;
const catalogueNamespace = Buffer.from(
  "dc3098daad784477aa63ca939c904b12",
  "hex",
);
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const catalogueKey =
  /^(titles|seasons|people)\/[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/;

export function isCatalogueObjectKey(key: string): boolean {
  return catalogueKey.test(key);
}

export function catalogueObjectKey(
  identity: CatalogueMediaIdentity,
  variant: "CARD" | "MASTER" | "OPTIMIZED",
  format: "webp",
): string {
  const { ownerType, ownerId, mediaAssetId, mediaAssetVersionId } = identity;
  if (
    !Object.hasOwn(categories, ownerType) ||
    ![ownerId, mediaAssetId, mediaAssetVersionId].every(
      (id) => typeof id === "string" && identifier.test(id),
    ) ||
    !["CARD", "MASTER", "OPTIMIZED"].includes(variant) ||
    format !== "webp"
  )
    throw new StorageValidationError(
      "Invalid catalogue media identity or variant.",
      "INVALID_KEY",
    );

  // UUIDv5 over logical identity. Keep this namespace stable across releases.
  const name = [
    ownerType,
    ownerId,
    mediaAssetId,
    mediaAssetVersionId,
    variant,
    format,
  ].join("/");
  const bytes = createHash("sha1")
    .update(catalogueNamespace)
    .update(name)
    .digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const uuid = bytes
    .toString("hex", 0, 16)
    .replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
  return `${categories[ownerType]}/${uuid}.${format}`;
}
