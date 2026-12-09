import { expect, test } from "vitest";

import {
  formatCatalogueMetaParts,
  getCatalogueKindLabel,
  getCatalogueTitleHref,
} from "./catalogue-format";

test("builds canonical routes for games, movies, and series", () => {
  expect(getCatalogueTitleHref("GAME", "elden-ring")).toBe("/games/elden-ring");
  expect(getCatalogueTitleHref("MOVIE", "dune-part-two")).toBe(
    "/movies/dune-part-two",
  );
  expect(getCatalogueTitleHref("SERIES", "severance")).toBe(
    "/series/severance",
  );
  expect(getCatalogueTitleHref("GAME", "title with spaces")).toBe(
    "/games/title%20with%20spaces",
  );
});

test("formats media kind labels consistently", () => {
  expect(getCatalogueKindLabel("GAME")).toBe("Game");
  expect(getCatalogueKindLabel("MOVIE")).toBe("Movie");
  expect(getCatalogueKindLabel("SERIES")).toBe("Show");
});

test("formats metadata parts safely when releaseYear is absent", () => {
  expect(
    formatCatalogueMetaParts(
      { kind: "GAME", releaseYear: 2022 },
      { showKind: true },
    ),
  ).toStrictEqual(["Game", "2022"]);

  expect(
    formatCatalogueMetaParts(
      { kind: "MOVIE", releaseYear: null },
      { showKind: true },
    ),
  ).toStrictEqual(["Movie"]);

  expect(
    formatCatalogueMetaParts(
      { kind: "SERIES", releaseYear: null },
      { showKind: false },
    ),
  ).toStrictEqual([]);
});
