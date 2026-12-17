import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SearchResultRow } from "./search-result-row";
import type { SearchTitleResult } from "./search-types";

const baseResult: SearchTitleResult = {
  id: "game-1",
  item: {
    artworkUrl: null,
    id: "game-1",
    kind: "GAME",
    releaseDateLabel: "Sep 17, 2013",
    releaseYear: 2013,
    slug: "grand-theft-auto-v",
    title: "Grand Theft Auto V",
  },
  kind: "title",
};

describe("SearchResultRow", () => {
  it("renders matchedContent hint when child content matched and caps extra items", () => {
    const markup = renderToStaticMarkup(
      <SearchResultRow
        result={{
          ...baseResult,
          matchedContent: [
            { id: "v1", kind: "VERSION", name: "GTA V Enhanced" },
            { id: "v2", kind: "VERSION", name: "PC Edition" },
            { id: "v3", kind: "VERSION", name: "Next-Gen" },
          ],
        }}
      />,
    );

    expect(markup).toContain("Grand Theft Auto V");
    expect(markup).toContain(
      "Matches version: GTA V Enhanced, PC Edition (+1 more)",
    );
  });

  it("omits matchedContent hint when none is provided", () => {
    const markup = renderToStaticMarkup(
      <SearchResultRow result={baseResult} />,
    );
    expect(markup).toContain("Grand Theft Auto V");
    expect(markup).not.toContain("Matches ");
  });
});
