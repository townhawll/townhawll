import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { encodeCover } from "../src/cover-media.ts";

describe("shared cover preset", () => {
  it.each([
    [2400, 1800, 1280, 720],
    [401, 300, 400, 225],
    [320, 640, 320, 180],
  ])(
    "converts %i × %i to a single %i × %i metadata-free WebP",
    async (width, height, outWidth, outHeight) => {
      const original = await sharp({
        create: { width, height, channels: 3, background: "blue" },
      })
        .withMetadata({ orientation: 1 })
        .jpeg()
        .toBuffer();
      const output = await encodeCover(original);
      if (!output) throw new Error("Expected an optimized cover");
      const info = await sharp(output).metadata();
      expect(info).toMatchObject({
        width: outWidth,
        height: outHeight,
        format: "webp",
      });
      expect(info.exif).toBeUndefined();
      expect(info.pages ?? 1).toBe(1);
      expect(info.width).toBeLessThanOrEqual(width);
      expect(info.height).toBeLessThanOrEqual(height);
    },
  );
  it("rejects unreadable and undersized input", async () => {
    const small = await sharp({
      create: { width: 64, height: 64, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    expect(await encodeCover(small)).toBeNull();
    expect(await encodeCover(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
