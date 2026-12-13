import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TitleSeasonsRow } from "./title-seasons-row";
import type { TitleDetailSeason } from "./title-detail-types";

vi.mock("@/lib/season-watch-action", () => ({
  setSeasonWatchedAction: vi.fn(),
}));

const seasons: TitleDetailSeason[] = [
  {
    airDate: "2020-05-15",
    episodeCount: 9,
    id: "season-1",
    name: "Season 1",
    posterUrl: "https://media.example.test/s1.webp",
    seasonNumber: 1,
  },
  {
    airDate: "2025-01-17",
    episodeCount: 8,
    id: "season-2",
    name: "Season 2",
    posterUrl: null,
    seasonNumber: 2,
  },
];

describe("TitleSeasonsRow", () => {
  it("renders nothing when seasons are empty", () => {
    const markup = renderToStaticMarkup(
      <TitleSeasonsRow slug="example" titleId="example-id" seasons={[]} />,
    );
    expect(markup).toBe("");
  });

  it("renders season cards with metadata, review count, and watched state", () => {
    const markup = renderToStaticMarkup(
      <TitleSeasonsRow
        fallbackPosterUrl="https://media.example.test/fallback.webp"
        slug="example"
        titleId="example-id"
        engagement={{ "season-1": { watched: true, reviews: 1053, votes: [] } }}
        seasons={seasons}
      />,
    );
    expect(markup).toContain("Seasons");
    expect(markup).toContain("Season 1");
    expect(markup).toContain("2020 • 9 Episodes");
    expect(markup).toContain("Season 2");
    expect(markup).toContain("2025 • 8 Episodes");
    expect(markup).toContain("1,053 Reviews");
    expect(markup).toContain('href="/series/example/seasons/2"');
    expect(markup.match(/1,053 Reviews/g)).toHaveLength(1);
    expect(markup).toContain('aria-label="Mark Season 1 as unwatched"');
  });
});
