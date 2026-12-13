import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TitleTrailerDialog } from "./title-trailer-dialog";
import type { TitleDetailVideo } from "./title-detail-types";

const trailer: TitleDetailVideo = {
  embedUrl:
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1",
  id: "vid-1",
  isPrimary: true,
  languageCode: "en",
  name: "Official Trailer",
  type: "TRAILER",
};

const teaser: TitleDetailVideo = {
  embedUrl:
    "https://www.youtube-nocookie.com/embed/abcdefghijk?rel=0&playsinline=1",
  id: "vid-2",
  isPrimary: false,
  languageCode: "en",
  name: "Reveal Teaser",
  type: "TEASER",
};

describe("TitleTrailerDialog", () => {
  it("renders nothing when no videos are available", () => {
    const markup = renderToStaticMarkup(
      <TitleTrailerDialog title="Mafia: The Old Country" videos={[]} />,
    );
    expect(markup).toBe("");
  });

  it("renders an enabled hero play button for trailers and teasers", () => {
    const markup = renderToStaticMarkup(
      <TitleTrailerDialog
        title="Mafia: The Old Country"
        variant="hero"
        videos={[trailer, teaser]}
      />,
    );
    expect(markup).toContain('aria-label="Watch trailer"');
    expect(markup).not.toContain("disabled");
    expect(markup).toContain("Official Trailer");
    expect(markup).toContain("Reveal Teaser");
  });

  it("labels teaser-only buttons as Watch teaser", () => {
    const markup = renderToStaticMarkup(
      <TitleTrailerDialog
        title="Mafia: The Old Country"
        variant="button"
        videos={[teaser]}
      />,
    );
    expect(markup).toContain("Watch teaser");
    expect(markup).not.toMatch(/\sdisabled(?:=""|>|\s)/);
  });
});
