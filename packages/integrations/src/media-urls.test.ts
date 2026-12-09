import { describe, expect, it } from "vitest";
import {
  providerVideoEmbedUrl,
  providerVideoThumbnailUrl,
} from "./media-urls.ts";

describe("provider video preview URLs", () => {
  it("constructs a privacy-enhanced YouTube embed without autoplay", () => {
    const url = new URL(
      providerVideoEmbedUrl({
        platform: "YouTube",
        externalKey: "abcde-fgh_1",
      })!,
    );
    expect(url.origin).toBe("https://www.youtube-nocookie.com");
    expect(url.pathname).toBe("/embed/abcde-fgh_1");
    expect(url.searchParams.get("playsinline")).toBe("1");
    expect(url.searchParams.has("autoplay")).toBe(false);
    expect(
      providerVideoThumbnailUrl({
        platform: "YouTube",
        externalKey: "abcde-fgh_1",
      }),
    ).toBe("https://i.ytimg.com/vi/abcde-fgh_1/mqdefault.jpg");
  });
  it("embeds Vimeo and leaves unsupported thumbnails to the UI fallback", () => {
    expect(
      providerVideoEmbedUrl({ platform: "Vimeo", externalKey: "123456789" }),
    ).toBe("https://player.vimeo.com/video/123456789?dnt=1");
    expect(
      providerVideoThumbnailUrl({
        platform: "Vimeo",
        externalKey: "123456789",
      }),
    ).toBeNull();
  });
  it.each([
    { platform: "Other", externalKey: "abcdefghijk" },
    { platform: "https://evil.test", externalKey: "abcdefghijk" },
    { platform: "YouTube", externalKey: "abcdefghijk?autoplay=1" },
    { platform: "YouTube", externalKey: "../abcdefghijk" },
    { platform: "YouTube", externalKey: "short" },
    { platform: "Vimeo", externalKey: "123/../../evil" },
    { platform: "Vimeo", externalKey: "0" },
  ])(
    "rejects an unsupported or unsafe reference: $platform / $externalKey",
    (reference) => {
      expect(providerVideoEmbedUrl(reference)).toBeNull();
      expect(providerVideoThumbnailUrl(reference)).toBeNull();
    },
  );
});
