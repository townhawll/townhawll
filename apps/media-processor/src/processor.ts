import { createHash } from "node:crypto";

import { createLogger } from "@townhawll/observability/logger";
import sharp, { type ResizeOptions } from "sharp";

import {
  imageMimeTypes,
  type ProcessedVariant,
  type ProcessingInput,
  type ProcessingResult,
  type ProfileId,
} from "./contracts.js";
import { processingProfiles, type ProcessingProfiles } from "./profiles.js";
import { sharpTimeoutSeconds, validateSourceImage } from "./source-image.js";

export const maxConcurrentImages = 2;
const waiters: (() => void)[] = [];
let activeImages = 0;

type ValidatedSource = Extract<
  Awaited<ReturnType<typeof validateSourceImage>>,
  { ok: true }
>;

type VariantSettings<Id extends ProfileId> = {
  type: ProcessingProfiles[Id]["variants"][number]["type"];
  maxWidth: number;
  maxHeight: number;
  format: "webp";
  quality: number;
};

async function encodeVariant<Id extends ProfileId>(
  original: ValidatedSource,
  settings: VariantSettings<Id>,
  resize: Pick<ResizeOptions, "fit" | "withoutEnlargement">,
) {
  const { raw, pixels } = original;
  const bytes = await sharp(pixels, { raw })
    .resize({ ...resize, width: settings.maxWidth, height: settings.maxHeight })
    .webp({ quality: settings.quality })
    .timeout({ seconds: sharpTimeoutSeconds })
    .toBuffer();

  const output = sharp(bytes, { failOn: "warning" });
  const { format, width, height, pages } = await output.metadata();
  const scale = Math.min(
    1,
    settings.maxWidth / raw.width,
    settings.maxHeight / raw.height,
  );
  if (
    format !== settings.format ||
    !width ||
    !height ||
    width > Math.min(settings.maxWidth, raw.width) ||
    height > Math.min(settings.maxHeight, raw.height) ||
    Math.abs(width - Math.max(1, raw.width * scale)) > 1 ||
    Math.abs(height - Math.max(1, raw.height * scale)) > 1 ||
    (pages ?? 1) !== 1
  )
    throw new Error("Generated variant does not match its profile");
  // Read the complete image to detect corrupt output beyond the header.
  await output.stats();

  return {
    type: settings.type,
    bytes,
    byteSize: bytes.length,
    width,
    height,
    format,
    mimeType: imageMimeTypes[format],
    contentHash: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function renderProfile<Id extends ProfileId>(
  profile: Id,
  definition: {
    version: ProcessingProfiles[Id]["version"];
    resize: Pick<ResizeOptions, "fit" | "withoutEnlargement">;
    variants: readonly [VariantSettings<Id>, ...VariantSettings<Id>[]];
  },
  original: ValidatedSource,
  start: number,
) {
  const { source } = original;
  const [first, ...rest] = definition.variants;
  const requiredVariantCount = definition.variants.length;
  let current: ProcessedVariant["type"] = first.type;

  async function render(settings: VariantSettings<Id>) {
    current = settings.type;
    return {
      ...(await encodeVariant<Id>(original, settings, definition.resize)),
      profile,
      profileVersion: definition.version,
    };
  }

  try {
    const firstVariant = await render(first);
    const variants: [typeof firstVariant, ...(typeof firstVariant)[]] = [
      firstVariant,
    ];
    let totalOutputByteSize = firstVariant.byteSize;
    for (const settings of rest) {
      const variant = await render(settings);
      variants.push(variant);
      totalOutputByteSize += variant.byteSize;
    }
    return {
      ok: true,
      source,
      variants,
      totalOutputByteSize,
      requiredVariantCount,
      durationMs: performance.now() - start,
    } as const;
  } catch {
    return {
      ok: false,
      source,
      requiredVariantCount,
      failure: {
        stage: "transform",
        code: "TRANSFORM_FAILED",
        variant: current,
      },
      durationMs: performance.now() - start,
    } as const;
  }
}

async function processImageWithinSlot(
  input: ProcessingInput,
): Promise<ProcessingResult> {
  const start = performance.now();
  const { profile, profileVersion } = input;
  const definition = Object.hasOwn(processingProfiles, profile)
    ? processingProfiles[profile]
    : undefined;
  if (!definition || definition.version !== profileVersion) {
    return {
      ok: false,
      failure: { stage: "profile", code: "UNKNOWN_PROFILE_VERSION" },
      durationMs: performance.now() - start,
    };
  }
  const original = await validateSourceImage(input.bytes);
  if (!original.ok) {
    return {
      ...original,
      requiredVariantCount: definition.variants.length,
      durationMs: performance.now() - start,
    };
  }

  switch (profile) {
    case "poster":
      return renderProfile(profile, processingProfiles.poster, original, start);
    case "hero":
      return renderProfile(profile, processingProfiles.hero, original, start);
    case "portrait":
      return renderProfile(
        profile,
        processingProfiles.portrait,
        original,
        start,
      );
  }
}

let logger: ReturnType<typeof createLogger> | undefined;

export async function processImage(
  input: ProcessingInput,
): Promise<ProcessingResult> {
  logger ??= createLogger("media-processor", process.stderr);
  if (activeImages < maxConcurrentImages) activeImages++;
  else await new Promise<void>((resolve) => waiters.push(resolve));

  try {
    const result = await processImageWithinSlot(input);
    if (result.ok) {
      logger.info(
        {
          event: "media.processing.completed",
          profile: result.variants[0].profile,
          requiredVariantCount: result.requiredVariantCount,
          durationMs: result.durationMs,
          sourceByteSize: result.source.byteSize,
          totalOutputByteSize: result.totalOutputByteSize,
        },
        "Image processing completed",
      );
    } else {
      logger.warn(
        {
          event: "media.processing.failed",
          ...result.failure,
          durationMs: result.durationMs,
        },
        "Image processing failed",
      );
    }
    return result;
  } finally {
    const next = waiters.shift();
    if (next) next();
    else activeImages--;
  }
}
