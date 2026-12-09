import { createHash, randomUUID } from "node:crypto";

import { createCatalogueR2Storage } from "@townhawll/storage/catalogue-r2";
import sharp from "sharp";
import { expect, it } from "vitest";

import { processAndStoreImageFromUrl } from "../src/store-source.js";
import { processingProfiles } from "../src/profiles.js";

it.skipIf(process.env.TOWNHAWLL_R2_SMOKE !== "1")(
  "round trips optimized provider artwork through a dedicated R2 test bucket",
  async () => {
    const bucket = process.env.R2_BUCKET_NAME?.trim();
    if (!bucket?.endsWith("-test") || process.env.NODE_ENV === "production")
      throw new Error(
        "Use a non-production environment and set R2_BUCKET_NAME to a dedicated R2 test bucket ending in -test.",
      );
    const storage = createCatalogueR2Storage();
    const created = new Set<string>();
    const samples = [
      ["poster", "SEASON", "8cdWjvZQUExUUTzyp4t6EDMubfO"],
      ["hero", "TITLE", "8sNiAPPYU14PUepFNeSNGUTiHW"],
      ["portrait", "PERSON", "4Xujtewxqt6aU0Y81tsS9gkjizk"],
    ] as const;
    try {
      for (const [profile, ownerType, image] of samples) {
        const input = {
          profile,
          profileVersion: "v1" as const,
          sourceUrl: `https://image.tmdb.org/t/p/original/${image}.jpg`,
          identity: {
            ownerType,
            ownerId: randomUUID(),
            mediaAssetId: randomUUID(),
            mediaAssetVersionId: randomUUID(),
          },
        };
        const result = await processAndStoreImageFromUrl(input, storage);
        if ("storedVariants" in result)
          for (const variant of result.storedVariants)
            if (variant.disposition === "created")
              created.add(variant.objectKey);
        if (!result.ok)
          throw new Error(
            `Smoke test failed for ${profile} (${result.failure.code}).`,
          );
        expect(result.storedVariants.map((variant) => variant.type)).toEqual(
          processingProfiles[profile].variants.map((variant) => variant.type),
        );
        for (const variant of result.storedVariants) {
          expect(variant.disposition).toBe("created");
          const bytes = await storage.readObject(
            variant.objectKey,
            variant.byteSize,
          );
          expect(bytes.byteLength).toBe(variant.byteSize);
          expect(createHash("sha256").update(bytes).digest("hex")).toBe(
            variant.contentHash,
          );
          expect(await sharp(bytes).metadata()).toMatchObject({
            width: variant.width,
            height: variant.height,
            format: "webp",
          });
        }
        const retry = await processAndStoreImageFromUrl(input, storage);
        if (!retry.ok)
          throw new Error(
            `Smoke retry failed for ${profile} (${retry.failure.code}).`,
          );
        expect(retry.storedVariants).toMatchObject(
          result.storedVariants.map(({ objectKey, contentHash }) => ({
            objectKey,
            contentHash,
            disposition: "reused",
            verification: "DOWNLOADED_SHA256",
          })),
        );
      }
    } finally {
      const cleaned = await Promise.allSettled(
        [...created].map((key) => storage.deleteObject(key)),
      );
      expect(cleaned.every(({ status }) => status === "fulfilled")).toBe(true);
    }
  },
  120_000,
);
