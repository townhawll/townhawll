import type { ProcessingProfiles } from "./profiles.js";

export const maxSourceBytes = 20_000_000;

export type ProfileId = keyof ProcessingProfiles;

type ProfileReference<Id extends ProfileId> = Readonly<{
  profile: Id;
  profileVersion: ProcessingProfiles[Id]["version"];
}>;

type ImageMetadata = Readonly<{
  byteSize: number;
  width: number;
  height: number;
}>;

export const imageMimeTypes = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
} as const;

type ImageMimeTypes = typeof imageMimeTypes;

type ImageEncoding<Format extends keyof ImageMimeTypes> = {
  [Type in Format]: Readonly<{ format: Type; mimeType: ImageMimeTypes[Type] }>;
}[Format];

export type SourceImage = ImageMetadata &
  ImageEncoding<keyof ImageMimeTypes> &
  Readonly<{ orientation?: number }>;

export type ProcessingInput = {
  [Id in ProfileId]: ProfileReference<Id> & Readonly<{ bytes: Uint8Array }>;
}[ProfileId];

export type ProcessedVariant<Id extends ProfileId = ProfileId> = {
  [Profile in Id]: ProfileReference<Profile> &
    ImageMetadata &
    ImageEncoding<ProcessingProfiles[Profile]["variants"][number]["format"]> &
    Readonly<{
      type: ProcessingProfiles[Profile]["variants"][number]["type"];
      bytes: Uint8Array;
      /** Hex-encoded SHA-256 of the output bytes. */
      contentHash: string;
    }>;
}[Id];

export type SourceFailure = {
  stage: "inspect";
  code:
    | "EMPTY_INPUT"
    | "INVALID_IMAGE"
    | "UNSUPPORTED_FORMAT"
    | "MULTIPLE_IMAGES"
    | "BYTE_LIMIT_EXCEEDED"
    | "PIXEL_LIMIT_EXCEEDED";
};

export type ProcessingFailure =
  | { stage: "profile"; code: "UNKNOWN_PROFILE_VERSION" }
  | SourceFailure
  | {
      stage: "transform";
      code: "TRANSFORM_FAILED";
      variant: ProcessedVariant["type"];
    };

export type ProcessingResult =
  | {
      [Id in ProfileId]: Readonly<{
        ok: true;
        source: SourceImage;
        variants: readonly [ProcessedVariant<Id>, ...ProcessedVariant<Id>[]];
        totalOutputByteSize: number;
        requiredVariantCount: number;
        durationMs: number;
      }>;
    }[ProfileId]
  | Readonly<{
      ok: false;
      source?: SourceImage;
      failure: ProcessingFailure;
      requiredVariantCount?: number;
      durationMs: number;
    }>;
