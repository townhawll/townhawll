import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";

import sharp, { type Sharp } from "sharp";
import { describe, expect, it, vi } from "vitest";

import { processImage } from "../src/processor.js";
import { maxSourceBytes } from "../src/contracts.js";
import { validateSourceImage } from "../src/source-image.js";

function image(width: number, height: number, background = "#dd4444") {
  return sharp({ create: { width, height, channels: 4, background } });
}

function pngChunk(type: string, payload: Buffer) {
  const bytes = Buffer.alloc(12 + payload.length);
  bytes.writeUInt32BE(payload.length);
  bytes.write(type, 4, "ascii");
  payload.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

describe("processImage", () => {
  it.each([
    {
      profile: "poster",
      width: 1300,
      height: 1950,
      expected: [
        ["CARD", 400, 600],
        ["MASTER", 1000, 1500],
      ],
    },
    {
      profile: "hero",
      width: 2400,
      height: 1200,
      expected: [["OPTIMIZED", 1920, 960]],
    },
    {
      profile: "portrait",
      width: 600,
      height: 1200,
      expected: [["OPTIMIZED", 240, 480]],
    },
  ] as const)(
    "generates verified $profile variants and exact byte metadata",
    async ({ profile, width, height, expected }) => {
      const png = await image(width, height).png().toBuffer();
      const payload = Buffer.concat([Buffer.of(0), png, Buffer.of(0)]).subarray(
        1,
        -1,
      );
      const result = await processImage({
        profile,
        profileVersion: "v1",
        bytes: payload,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.source).toEqual({
        format: "png",
        mimeType: "image/png",
        byteSize: png.length,
        width,
        height,
      });
      expect(result.durationMs).toBeGreaterThan(0);
      expect(result.requiredVariantCount).toBe(expected.length);
      expect(
        result.variants.map((variant) => [
          variant.type,
          variant.width,
          variant.height,
        ]),
      ).toEqual(expected);
      expect(result.totalOutputByteSize).toBe(
        result.variants.reduce((sum, v) => sum + v.bytes.length, 0),
      );
      for (const variant of result.variants) {
        expect(variant).toMatchObject({
          profile,
          profileVersion: "v1",
          format: "webp",
          mimeType: "image/webp",
          byteSize: variant.bytes.length,
          contentHash: createHash("sha256").update(variant.bytes).digest("hex"),
        });
        expect(await sharp(variant.bytes).metadata()).toMatchObject({
          format: "webp",
          width: variant.width,
          height: variant.height,
          space: "srgb",
        });
      }
    },
  );

  it("preserves a tiny transparent source without enlargement", async () => {
    const bytes = await image(2, 1, "#12345680").webp().toBuffer();
    const result = await processImage({
      profile: "poster",
      profileVersion: "v1",
      bytes,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toMatchObject({
      format: "webp",
      mimeType: "image/webp",
    });
    for (const variant of result.variants) {
      const actual = sharp(variant.bytes);
      expect(await actual.metadata()).toMatchObject({
        width: 2,
        height: 1,
        hasAlpha: true,
      });
      expect((await actual.raw().toBuffer())[3]).toBe(128);
    }
  });

  it("applies EXIF orientation and converts grayscale to sRGB while stripping metadata", async () => {
    const bytes = await image(4, 2)
      .toColourspace("b-w")
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const result = await processImage({
      profile: "hero",
      profileVersion: "v1",
      bytes,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toEqual({
      byteSize: bytes.length,
      width: 4,
      height: 2,
      format: "jpeg",
      mimeType: "image/jpeg",
      orientation: 6,
    });
    const output = await sharp(result.variants[0].bytes).metadata();
    expect(output).toMatchObject({ width: 2, height: 4, space: "srgb" });
    expect(output).not.toHaveProperty("exif");
    expect(output).not.toHaveProperty("orientation");
    expect(output).not.toHaveProperty("icc");
  });

  it("limits concurrent image jobs to two and processes the waiting jobs", async () => {
    const bytes = await image(2, 2).png().toBuffer();
    const prototype = Object.getPrototypeOf(sharp()) as Pick<Sharp, "stats">;
    const original = prototype.stats;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let active = 0;
    let peak = 0;
    const stats = vi
      .spyOn(prototype, "stats")
      .mockImplementation(async function (this: Sharp) {
        active++;
        peak = Math.max(peak, active);
        try {
          await gate;
          return await original.call(this);
        } finally {
          active--;
        }
      });
    const jobs = Promise.all(
      Array.from({ length: 5 }, () =>
        processImage({ profile: "hero", profileVersion: "v1", bytes }),
      ),
    );
    try {
      await vi.waitFor(() => expect(stats).toHaveBeenCalledTimes(2));
      release();
      expect((await jobs).every((result) => result.ok)).toBe(true);
      expect(stats).toHaveBeenCalledTimes(5);
      expect(peak).toBe(2);
    } finally {
      release();
      await jobs;
      stats.mockRestore();
    }
  });

  it("fails the entire poster when the MASTER encoder returns the wrong format", async () => {
    const bytes = await image(8, 8).png().toBuffer();
    const prototype = Object.getPrototypeOf(sharp()) as Pick<Sharp, "webp">;
    const original = prototype.webp;
    const webp = vi
      .spyOn(prototype, "webp")
      .mockImplementationOnce(function (this: Sharp, options) {
        return original.call(this, options);
      })
      .mockImplementationOnce(function (this: Sharp) {
        return this.png();
      });
    try {
      const result = await processImage({
        profile: "poster",
        profileVersion: "v1",
        bytes,
      });
      expect(result).toMatchObject({
        ok: false,
        requiredVariantCount: 2,
        failure: {
          stage: "transform",
          code: "TRANSFORM_FAILED",
          variant: "MASTER",
        },
      });
      expect(result).not.toHaveProperty("variants");
    } finally {
      webp.mockRestore();
    }
    await expect(
      processImage({ profile: "poster", profileVersion: "v1", bytes }),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe("validateSourceImage", () => {
  it("reports empty, oversized, unsupported and corrupt sources separately", async () => {
    const gif = await image(2, 2).gif().toBuffer();
    const tiff = await image(2, 2).tiff().toBuffer();
    const png = await image(2, 2).png().toBuffer();
    const jpeg = await image(20, 20).jpeg().toBuffer();
    for (const [bytes, code] of [
      [Buffer.alloc(0), "EMPTY_INPUT"],
      [Buffer.alloc(maxSourceBytes + 1), "BYTE_LIMIT_EXCEEDED"],
      [gif, "UNSUPPORTED_FORMAT"],
      [tiff, "UNSUPPORTED_FORMAT"],
      [
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        "UNSUPPORTED_FORMAT",
      ],
      [png.subarray(0, 8), "INVALID_IMAGE"],
      [jpeg.subarray(0, -12), "INVALID_IMAGE"],
    ] as const) {
      await expect(validateSourceImage(bytes)).resolves.toEqual({
        ok: false,
        failure: { stage: "inspect", code },
      });
    }
  });

  it("rejects a PNG with a missing or incomplete terminal chunk", async () => {
    const png = await image(2, 2).png().toBuffer();
    for (const trim of [1, 12]) {
      await expect(
        validateSourceImage(png.subarray(0, -trim)),
      ).resolves.toEqual({
        ok: false,
        failure: { stage: "inspect", code: "INVALID_IMAGE" },
      });
    }
  });

  it("rejects oversized header dimensions before decoding pixels", async () => {
    const png = await image(2, 2).png().toBuffer();
    const header = Buffer.from(png.subarray(16, 29));
    header.writeUInt32BE(8001);
    header.writeUInt32BE(5000, 4);
    const large = Buffer.concat([
      png.subarray(0, 8),
      pngChunk("IHDR", header),
      png.subarray(33),
    ]);
    await expect(validateSourceImage(large)).resolves.toMatchObject({
      ok: false,
      failure: { stage: "inspect", code: "PIXEL_LIMIT_EXCEEDED" },
    });
  });

  it("rejects animated WebP, APNG controls and multi-picture JPEG", async () => {
    const webp = await sharp(Buffer.from([255, 0, 0, 255, 0, 255, 0, 255]), {
      raw: { width: 1, height: 2, channels: 4, pageHeight: 1 },
    })
      .webp({ delay: [100, 100] })
      .toBuffer();
    expect((await sharp(webp).metadata()).pages).toBe(2);

    const png = await image(2, 2).png().toBuffer();
    const animationControl = Buffer.alloc(8);
    animationControl.writeUInt32BE(2);
    const apng = Buffer.concat([
      png.subarray(0, 33),
      pngChunk("acTL", animationControl),
      png.subarray(33),
    ]);

    const jpeg = await image(2, 2).jpeg().toBuffer();
    const mpo = Buffer.concat([
      jpeg.subarray(0, 2),
      Buffer.from([0xff, 0xe2, 0, 6]),
      Buffer.from("MPF\0"),
      jpeg.subarray(2),
    ]);
    for (const bytes of [webp, apng, mpo]) {
      await expect(validateSourceImage(bytes)).resolves.toMatchObject({
        ok: false,
        failure: { stage: "inspect", code: "MULTIPLE_IMAGES" },
      });
    }
  });
});
