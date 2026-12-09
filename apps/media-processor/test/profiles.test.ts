import { describe, expect, expectTypeOf, it } from "vitest";

import type {
  ProcessedVariant,
  ProcessingInput,
  ProcessingResult,
  SourceImage,
} from "../src/contracts.js";
import { processingProfiles } from "../src/profiles.js";

describe("catalogue image profiles", () => {
  it("keeps the agreed variant sets, dimensions and encoding", () => {
    expect(Object.keys(processingProfiles)).toEqual([
      "poster",
      "hero",
      "portrait",
    ]);
    expect(processingProfiles.poster.variants).toEqual([
      {
        type: "CARD",
        maxWidth: 400,
        maxHeight: 600,
        format: "webp",
        quality: 75,
      },
      {
        type: "MASTER",
        maxWidth: 1000,
        maxHeight: 1500,
        format: "webp",
        quality: 75,
      },
    ]);
    expect(processingProfiles.hero.variants).toEqual([
      {
        type: "OPTIMIZED",
        maxWidth: 1920,
        maxHeight: 1280,
        format: "webp",
        quality: 90,
      },
    ]);
    expect(processingProfiles.portrait.variants).toEqual([
      {
        type: "OPTIMIZED",
        maxWidth: 320,
        maxHeight: 480,
        format: "webp",
        quality: 75,
      },
    ]);
    for (const profile of Object.values(processingProfiles)) {
      expect(profile.version).toBe("v1");
      expect(profile.resize).toEqual({
        fit: "inside",
        withoutEnlargement: true,
      });
    }
  });

  it("ties result formats and variant types to the profile and distinguishes failures", () => {
    expectTypeOf<ProcessingInput["profileVersion"]>().toEqualTypeOf<"v1">();
    expectTypeOf<ProcessedVariant<"poster">["type"]>().toEqualTypeOf<
      "CARD" | "MASTER"
    >();
    expectTypeOf<
      ProcessedVariant<"hero">["type"]
    >().toEqualTypeOf<"OPTIMIZED">();
    expectTypeOf<ProcessedVariant["mimeType"]>().toEqualTypeOf<"image/webp">();
    expectTypeOf<
      Extract<SourceImage, { format: "jpeg" }>["mimeType"]
    >().toEqualTypeOf<"image/jpeg">();
    expectTypeOf<
      Extract<ProcessingResult, { ok: true }>["variants"][0]
    >().toExtend<ProcessedVariant>();
    expectTypeOf<Extract<ProcessingResult, { ok: false }>>().not.toHaveProperty(
      "variants",
    );
  });
});
