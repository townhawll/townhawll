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
  expect(mapped.gameVersions).toStrictEqual([]);
  expect(mapped.gameEditions).toStrictEqual([]);
  expect(mapped.gameAddOns).toStrictEqual([]);
  expect(mapped.gameRequirements).toStrictEqual([]);
});

test("maps GAME detail versions, editions, add-ons, requirements, and unioned platforms", () => {
  const gameDetail: PublicTitleDetail = {
    engagementOpen: true,
    ...baseCard,
    id: "game-1",
    kind: "GAME",
    platforms: [{ name: "PC", slug: "pc" }],
    slug: "grand-theft-auto-v",
    title: "Grand Theft Auto V",
    ageRating: "18+",
    backdropUrl: null,
    certification: null,
    companies: [],
    credits: [],
    franchises: [],
    hasTrailer: false,
    game: {
      addOns: [
        {
          description: "Story bonus pack.",
          id: "addon-1",
          kind: "BONUS_CONTENT",
          name: "Starter Bonus",
          releaseDate: { precision: "YEAR", year: 2015 },
        },
      ],
      audioLanguageCodes: [],
      completionTime: null,
      editions: [
        {
          description: "Complete bundle.",
          id: "edition-1",
          includedAddOns: [
            { id: "addon-1", kind: "BONUS_CONTENT", name: "Starter Bonus" },
          ],
          includedExpansions: [
            {
              ...baseCard,
              id: "exp-1",
              kind: "GAME",
              slug: "gta-online",
              title: "GTA Online",
            },
          ],
          includesBaseGame: true,
          name: "Premium Edition",
          platforms: [{ name: "PC", slug: "pc" }],
          releaseDate: { date: "2018-04-20", precision: "DAY" },
          version: {
            id: "ver-1",
            kind: "ENHANCED",
            name: "Enhanced Edition",
          },
        },
      ],
      gameType: "MAIN_GAME",
      modes: ["SINGLE_PLAYER"],
      platformReleases: [],
      primaryLanguageCode: "en",
      releaseStatus: "RELEASED",
      requirements: [
        {
          additionalNotes: null,
          cpu: "Intel Core i5",
          directX: "11",
          gpu: "GTX 660",
          os: "Windows 10",
          platform: "WINDOWS",
          ramMb: 8192,
          storageMb: 73728,
          tier: "MINIMUM",
        },
      ],
      versions: [
        {
          description: "Updated visuals.",
          id: "ver-1",
          kind: "ENHANCED",
          name: "Enhanced Edition",
          platformReleases: [
            {
              platform: { name: "PlayStation 5", slug: "ps5" },
              releaseDate: { date: "2022-03-15", precision: "DAY" },
              releaseStatus: "RELEASED",
            },
          ],
          releaseDate: { date: "2022-03-15", precision: "DAY" },
          requirements: [],
        },
      ],
    },
    keywords: [],
    movie: null,
    originalTitle: null,
    overview: "Open-world action game.",
    posterUrl: null,
    relationships: [],
    series: null,
    videos: [],
    watchProviders: [],
  };

  const mapped = toTitleDetailData(gameDetail);
  expect(mapped.platforms).toStrictEqual(["PC", "PlayStation 5"]);
  expect(mapped.gameVersions).toStrictEqual([
    {
      description: "Updated visuals.",
      id: "ver-1",
      kind: "ENHANCED",
      kindLabel: "Enhanced",
      name: "Enhanced Edition",
      platformReleases: [
        {
          platform: { name: "PlayStation 5", slug: "ps5" },
          releaseDateLabel: "Mar 15, 2022",
          releaseStatusLabel: "Released",
        },
      ],
      releaseDateLabel: "Mar 15, 2022",
      requirements: [],
    },
  ]);
  expect(mapped.gameEditions?.[0]).toMatchObject({
    id: "edition-1",
    includesBaseGame: true,
    name: "Premium Edition",
    platforms: ["PC"],
    releaseDateLabel: "Apr 20, 2018",
    version: {
      id: "ver-1",
      kindLabel: "Enhanced",
      name: "Enhanced Edition",
    },
    includedAddOns: [
      { id: "addon-1", kindLabel: "Bonus content", name: "Starter Bonus" },
    ],
  });
  expect(mapped.gameEditions?.[0]?.includedExpansions[0]?.slug).toBe(
    "gta-online",
  );
  expect(mapped.gameAddOns).toStrictEqual([
    {
      description: "Story bonus pack.",
      id: "addon-1",
      kindLabel: "Bonus content",
      name: "Starter Bonus",
      releaseDateLabel: "2015",
    },
  ]);
  expect(mapped.gameRequirements).toHaveLength(1);
});
