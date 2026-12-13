import type {
  PublicCatalogueCard,
  PublicTitleDetail,
} from "@townhawll/content/public-catalogue";
import { expect, test } from "vitest";

import {
  formatPublicReleaseDateLabel,
  toCatalogueTitleItem,
  toTitleDetailData,
} from "./public-catalogue-adapters";

const baseCard: PublicCatalogueCard = {
  artworkUrl: "https://media.example.test/poster-card.webp",
  genres: [{ name: "Sci-Fi", slug: "sci-fi" }],
  id: "title-1",
  isAnime: false,
  keywords: [{ name: "Cyberpunk", slug: "cyberpunk", type: "THEME" }],
  kind: "MOVIE",
  platforms: [],
  releaseDate: { date: "2024-03-01", precision: "DAY" },
  releaseYear: 2024,
  slug: "dune-part-two-2024",
  title: "Dune: Part Two",
};

test("formats DAY, MONTH, YEAR, and null release dates cleanly", () => {
  expect(
    formatPublicReleaseDateLabel({ date: "2024-03-01", precision: "DAY" }),
  ).toBe("Mar 1, 2024");
  expect(
    formatPublicReleaseDateLabel({ month: 11, precision: "MONTH", year: 2025 }),
  ).toBe("Nov 2025");
  expect(formatPublicReleaseDateLabel({ precision: "YEAR", year: 2026 })).toBe(
    "2026",
  );
  expect(formatPublicReleaseDateLabel(null)).toBeNull();
});

test("maps PublicCatalogueCard into A2 CatalogueTitleItem cleanly", () => {
  expect(toCatalogueTitleItem(baseCard)).toStrictEqual({
    artworkUrl: "https://media.example.test/poster-card.webp",
    id: "title-1",
    kind: "MOVIE",
    releaseDateLabel: "Mar 1, 2024",
    releaseYear: 2024,
    slug: "dune-part-two-2024",
    title: "Dune: Part Two",
  });
});

test("maps PublicTitleDetail into A3 TitleDetailData with deduped relations and credits", () => {
  const detail: PublicTitleDetail = {
    engagementOpen: true,
    ...baseCard,
    ageRating: "13+",
    backdropUrl: "https://media.example.test/hero.webp",
    certification: { country: "US", label: "PG-13", system: "MPA" },
    companies: [
      { id: "co-1", name: "Legendary Pictures", role: "PRODUCTION_COMPANY" },
      { id: "co-1", name: "Legendary Pictures", role: "STUDIO" },
    ],
    credits: [
      {
        characterName: "Paul Atreides",
        department: "Acting",
        featuredOrder: 1,
        id: "cr-1",
        job: null,
        person: {
          id: "per-1",
          imageUrl: "https://media.example.test/p1.webp",
          name: "Timothée Chalamet",
        },
        type: "CAST",
      },
      {
        characterName: null,
        department: "Directing",
        featuredOrder: 1,
        id: "cr-2",
        job: "Director",
        person: {
          id: "per-2",
          imageUrl: null,
          name: "Denis Villeneuve",
        },
        type: "CREW",
      },
      {
        characterName: null,
        department: "Writing",
        featuredOrder: 2,
        id: "cr-3",
        job: "Writer",
        person: {
          id: "per-2",
          imageUrl: null,
          name: "Denis Villeneuve",
        },
        type: "CREW",
      },
    ],
    franchises: [{ id: "fr-1", name: "Dune", type: "FRANCHISE" }],
    game: null,
    hasTrailer: true,
    movie: {
      dubbedLanguageCodes: [],
      originalLanguageCode: "en",
      productionCountryCodes: ["US", "CA"],
      runtimeMinutes: 166,
      status: "RELEASED",
    },
    originalTitle: "Dune: Part Two",
    overview: "Paul Atreides unites with Chani and the Fremen.",
    posterUrl: "https://media.example.test/poster-master.webp",
    relationships: [
      {
        direction: "OUTGOING",
        title: { ...baseCard, id: "title-2", slug: "dune-2021", title: "Dune" },
        type: "PREQUEL",
      },
      {
        direction: "INCOMING",
        title: { ...baseCard, id: "title-2", slug: "dune-2021", title: "Dune" },
        type: "SEQUEL",
      },
    ],
    series: null,
    videos: [
      {
        embedUrl: "https://www.youtube.com/embed/abc",
        id: "vid-1",
        isPrimary: true,
        languageCode: "en",
        name: "Official Trailer",
        type: "TRAILER",
      },
    ],
    watchProviders: [],
  };

  const mapped = toTitleDetailData(detail);
  expect(mapped.ageRating).toBe("PG-13");
  expect(mapped.director).toBe("Denis Villeneuve");
  expect(mapped.cast).toHaveLength(1);
  expect(mapped.crew).toHaveLength(1);
  expect(mapped.crew?.[0]?.role).toBe("Director / Writer");
  expect(mapped.productionCompanies).toStrictEqual([
    { id: "co-1", name: "Legendary Pictures", roleLabel: "PRODUCTION_COMPANY" },
  ]);
  expect(mapped.relatedTitles).toHaveLength(1);
  expect(mapped.statusLabel).toBe("Released");
  expect(mapped.themes).toStrictEqual(["Cyberpunk"]);
  expect(mapped.masterPosterUrl).toBe(detail.posterUrl);
  expect(mapped.videos).toStrictEqual(detail.videos);
  expect(mapped.cast?.[0]?.personId).toBe(detail.credits[0]?.person.id);
  expect(mapped.taxonomyLinks?.map(({ href }) => href)).toEqual([
    "/browse?type=all&genre=sci-fi",
    "/browse?type=all&category=THEME%3Acyberpunk",
  ]);
});
