import { expect, test } from "vitest";

import {
  buildTitleFactItems,
  buildTitleHeroMetaItems,
  formatRuntimeMinutes,
  formatSeasonsCount,
} from "./title-detail-format";
import type { TitleDetailData } from "./title-detail-types";

test("formats runtime minutes cleanly", () => {
  expect(formatRuntimeMinutes(null)).toBeNull();
  expect(formatRuntimeMinutes(0)).toBeNull();
  expect(formatRuntimeMinutes(45)).toBe("45m");
  expect(formatRuntimeMinutes(120)).toBe("2h");
  expect(formatRuntimeMinutes(166)).toBe("2h 46m");
});

test("formats seasons count cleanly", () => {
  expect(formatSeasonsCount(null)).toBeNull();
  expect(formatSeasonsCount(0)).toBeNull();
  expect(formatSeasonsCount(1)).toBe("1 Season");
  expect(formatSeasonsCount(3)).toBe("3 Seasons");
});

test("builds hero metadata items per content type and omits missing values", () => {
  const game: TitleDetailData = {
    developers: [{ id: "d1", name: "FromSoftware" }],
    id: "g1",
    kind: "GAME",
    platforms: ["PC", "PS5"],
    releaseDateLabel: "Feb 25, 2022",
    slug: "elden-ring",
    title: "Elden Ring",
  };
  expect(buildTitleHeroMetaItems(game)).toStrictEqual([
    { label: "Release", value: "Feb 25, 2022" },
    { label: "Platforms", value: "PC, PS5" },
    { label: "Developer", value: "FromSoftware" },
  ]);

  const movie: TitleDetailData = {
    director: "Denis Villeneuve",
    id: "m1",
    kind: "MOVIE",
    language: "English",
    runtimeMinutes: 166,
    slug: "dune-part-two",
    title: "Dune: Part Two",
  };
  expect(buildTitleHeroMetaItems(movie)).toStrictEqual([
    { label: "Directed by", value: "Denis Villeneuve" },
    { label: "Runtime", value: "2h 46m" },
    { label: "Language", value: "English" },
  ]);

  const series: TitleDetailData = {
    id: "s1",
    kind: "SERIES",
    seasonsCount: 2,
    slug: "severance",
    statusLabel: "Returning Series",
    title: "Severance",
  };
  expect(buildTitleHeroMetaItems(series)).toStrictEqual([
    { label: "Seasons", value: "2 Seasons" },
    { label: "Status", value: "Returning Series" },
  ]);
});

test("builds fact panel items without inventing unavailable fields", () => {
  const minimalMovie: TitleDetailData = {
    id: "m2",
    kind: "MOVIE",
    slug: "untitled-film",
    title: "Untitled Film",
  };

  expect(buildTitleFactItems(minimalMovie)).toStrictEqual([]);
});
