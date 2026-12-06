import sharp, { type Raw } from "sharp";

import {
  imageMimeTypes,
  type SourceFailure,
  type SourceImage,
} from "./contracts.js";

export const maxSourceBytes = 20_000_000;
export const maxSourcePixels = 40_000_000;
export const sharpTimeoutSeconds = 30;

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function detectFormat(bytes: Buffer): SourceImage["format"] | undefined {
  if (bytes.subarray(0, 8).equals(pngSignature)) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "jpeg";
  if (
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.toString("latin1", 8, 12) === "WEBP"
  )
    return "webp";
}

function inspectPngChunks(bytes: Buffer): SourceFailure["code"] | undefined {
  // The decoder can return pixels from PNGs missing IEND and from APNGs.
  let animated = false;
  for (let offset = pngSignature.length; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const end = offset + size + 12;
    if (end > bytes.length) break;
    const name = bytes.toString("latin1", offset + 4, offset + 8);
    if (name === "IEND") {
      // The empty IEND chunk has a fixed CRC and ends the PNG datastream.
      if (
        size !== 0 ||
        end !== bytes.length ||
        bytes.readUInt32BE(end - 4) !== 0xae426082
      )
        return "INVALID_IMAGE";
      return animated ? "MULTIPLE_IMAGES" : undefined;
    }
    if (name === "acTL" || name === "fcTL" || name === "fdAT") animated = true;
    offset = end;
  }
  return "INVALID_IMAGE";
}

function hasMultipleImages(
  bytes: Buffer,
  format: Exclude<SourceImage["format"], "png">,
) {
  if (format === "webp") {
    // The VP8X animation bit also covers containers with only one frame.
    const flags = bytes[20];
    return (
      bytes.toString("latin1", 12, 16) === "VP8X" &&
      flags !== undefined &&
      (flags & 0x02) !== 0
    );
  }

  // MPF identifies JPEG containers with auxiliary or additional images.
  let offset = 2;
  while (bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) break;
    const size = bytes.readUInt16BE(offset);
    if (size < 2 || offset + size > bytes.length) break;
    if (
      marker === 0xe2 &&
      size >= 6 &&
      bytes.toString("latin1", offset + 2, offset + 6) === "MPF\0"
    )
      return true;
    offset += size;
  }

  return false;
}

type ValidatedSource = {
  ok: true;
  source: SourceImage;
  pixels: Buffer;
  raw: Raw;
};

function failure(code: SourceFailure["code"]) {
  return { ok: false, failure: { stage: "inspect", code } } as const;
}

export async function validateSourceImage(
  input: Uint8Array,
): Promise<ValidatedSource | { ok: false; failure: SourceFailure }> {
  if (input.byteLength === 0) return failure("EMPTY_INPUT");
  if (input.byteLength > maxSourceBytes) return failure("BYTE_LIMIT_EXCEEDED");

  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const format = detectFormat(bytes);
  if (!format) return failure("UNSUPPORTED_FORMAT");
  if (format === "png") {
    const issue = inspectPngChunks(bytes);
    if (issue) return failure(issue);
  }

  try {
    // Header inspection does not decode pixels. The actual decoder also enforces the limit below.
    const metadata = await sharp(bytes, {
      failOn: "warning",
      limitInputPixels: false,
    }).metadata();
    const { width, height, orientation, pages } = metadata;
    if (metadata.format !== format || !width || !height)
      return failure("INVALID_IMAGE");
    if (width * height > maxSourcePixels)
      return failure("PIXEL_LIMIT_EXCEEDED");
    if (
      (pages ?? 1) > 1 ||
      (format !== "png" && hasMultipleImages(bytes, format))
    )
      return failure("MULTIPLE_IMAGES");

    const { data, info } = await sharp(bytes, {
      failOn: "warning",
      limitInputPixels: maxSourcePixels,
    })
      .autoOrient()
      .toColourspace("srgb")
      .raw()
      .timeout({ seconds: sharpTimeoutSeconds })
      .toBuffer({ resolveWithObject: true });
    const source = {
      byteSize: bytes.length,
      width,
      height,
      ...(orientation === undefined ? {} : { orientation }),
      ...(format === "jpeg"
        ? { format, mimeType: imageMimeTypes.jpeg }
        : format === "png"
          ? { format, mimeType: imageMimeTypes.png }
          : { format, mimeType: imageMimeTypes.webp }),
    } satisfies SourceImage;

    return {
      ok: true,
      source,
      pixels: data,
      raw: { width: info.width, height: info.height, channels: info.channels },
    };
  } catch {
    return failure("INVALID_IMAGE");
  }
}
