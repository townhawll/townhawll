import { catalogueImageProvider } from "@townhawll/integrations/media-source";

import type { ProcessSourceInput } from "./process-source.js";
import { processingProfiles } from "./profiles.js";

type Artwork =
  | { ownerType: "TITLE" | "SEASON"; purpose: "POSTER"; profile: "poster" }
  | { ownerType: "TITLE"; purpose: "HERO_ART"; profile: "hero" }
  | { ownerType: "PERSON"; purpose: "PERSON_IMAGE"; profile: "portrait" };

export type CatalogueMediaRequest = Artwork &
  ProcessSourceInput & {
    ownerId: string;
    /** Caller-generated UUID. Reuse it for every delivery of the same operation. */
    operationId: string;
  };

export function isCatalogueMediaIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value)
  );
}

export function isMediaOperationId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      value,
    )
  );
}

export function isCatalogueMediaProfile(
  ownerType: string,
  purpose: string,
  profile: string,
): profile is Artwork["profile"] {
  return (
    (profile === "poster" &&
      purpose === "POSTER" &&
      (ownerType === "TITLE" || ownerType === "SEASON")) ||
    (profile === "hero" && purpose === "HERO_ART" && ownerType === "TITLE") ||
    (profile === "portrait" &&
      purpose === "PERSON_IMAGE" &&
      ownerType === "PERSON")
  );
}

export function validateCatalogueMediaRequest(input: CatalogueMediaRequest) {
  const {
    ownerType,
    purpose,
    profile,
    profileVersion,
    sourceUrl,
    operationId,
    ownerId,
  } = input;
  if (
    !isCatalogueMediaProfile(ownerType, purpose, profile) ||
    profileVersion !== processingProfiles[profile].version ||
    !isCatalogueMediaIdentifier(ownerId) ||
    !isMediaOperationId(operationId)
  )
    return { ok: false as const, code: "INVALID_REQUEST" };
  const url =
    typeof sourceUrl === "string" && sourceUrl.length <= 4096
      ? URL.parse(sourceUrl)
      : null;
  const provider = url && !url.hash ? catalogueImageProvider(url) : null;
  if (!provider) return { ok: false as const, code: "INVALID_SOURCE_URL" };
  const sourceType =
    profile === "portrait"
      ? "PROFILE"
      : profile === "hero"
        ? provider === "TMDB"
          ? "BACKDROP"
          : "ARTWORK"
        : provider === "TMDB"
          ? "POSTER"
          : "COVER";
  return { ok: true as const, provider, sourceType } as const;
}
