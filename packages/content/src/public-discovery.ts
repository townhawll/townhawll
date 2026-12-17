import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";

import { canonicalIdSchema } from "./contracts.ts";
import {
  cardSelect,
  posterCardSelect,
  optimizedArtworkUrl,
  publicCatalogueVisibility,
  toCard,
  toPosterCard,
  type PublicCataloguePoster,
} from "./public-catalogue.ts";
import { getFranchiseCoverUrl } from "./franchise-covers.ts";
import { franchiseMemberOrder } from "./franchise-membership.ts";
import { titlePosterSelect } from "./catalogue-media.ts";

const titleKind = z.enum(["MOVIE", "SERIES", "GAME"]);
type TitleKind = z.infer<typeof titleKind>;
const queryText = z.string().trim().max(150);
const pageInput = z.strictObject({
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(24),
});
type Page = z.output<typeof pageInput>;

function pageWindow({ page, pageSize }: Page) {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

export function textMatch(query: string) {
  return {
    contains: query.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive",
  } as const;
}

export function matchingTitles(query: string): Prisma.TitleWhereInput {
  const text = textMatch(query);
  return {
    OR: [
      { title: text },
      { originalTitle: text },
      { aliases: { some: { name: text } } },
      {
        game: {
          is: {
            OR: [
              {
                versions: {
                  some: { ...publicCatalogueVisibility, name: text },
                },
              },
              {
                editions: {
                  some: { ...publicCatalogueVisibility, name: text },
                },
              },
              {
                addOns: {
                  some: { ...publicCatalogueVisibility, name: text },
                },
              },
            ],
          },
        },
      },
    ],
  };
}

function visibleTitlesOfKind(kind?: TitleKind): Prisma.TitleWhereInput {
  return { ...publicCatalogueVisibility, ...(kind && { type: kind }) };
}

const browseInput = pageInput.extend({
  query: queryText.optional(),
  kind: titleKind.optional(),
  genreId: canonicalIdSchema.optional(),
  categoryId: canonicalIdSchema.optional(),
  franchiseId: canonicalIdSchema.optional(),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/)
    .max(35)
    .optional(),
  country: z
    .string()
    .regex(/^[a-zA-Z]{2}$/)
    .toUpperCase()
    .optional(),
  isAnime: z.boolean().optional(),
  platformSlug: z.string().trim().min(1).max(150).optional(),
  ageRating: z.string().trim().min(1).max(40).optional(),
  year: z.number().int().min(1).max(9999).optional(),
  sort: z
    .enum([
      "title-asc",
      "title-desc",
      "release-desc",
      "release-asc",
      "added-desc",
    ])
    .default("title-asc"),
});
export type PublicBrowseInput = z.input<typeof browseInput>;
type BrowseFilters = z.output<typeof browseInput>;
const browseOrder = {
  "title-asc": { title: "asc" },
  "title-desc": { title: "desc" },
  "release-desc": { primaryReleaseDate: { sort: "desc", nulls: "last" } },
  "release-asc": { primaryReleaseDate: { sort: "asc", nulls: "last" } },
  "added-desc": { createdAt: "desc" },
} as const satisfies Record<
  BrowseFilters["sort"],
  Prisma.TitleOrderByWithRelationInput
>;

function browseWhere(input: BrowseFilters): Prisma.TitleWhereInput {
  const {
    query,
    kind,
    genreId,
    categoryId,
    franchiseId,
    language,
    country,
    isAnime,
    platformSlug,
    ageRating,
    year,
  } = input;
  const criteria: Prisma.TitleWhereInput[] = [];
  if (query) criteria.push(matchingTitles(query));
  if (language) {
    const original = { equals: language, mode: "insensitive" } as const;
    criteria.push({
      OR: [
        {
          movie: {
            OR: [
              { originalLanguageCode: original },
              { dubbedLanguageCodes: { has: language } },
            ],
          },
        },
        {
          series: {
            OR: [
              { originalLanguageCode: original },
              { dubbedLanguageCodes: { has: language } },
            ],
          },
        },
        {
          game: {
            OR: [
              { primaryLanguageCode: original },
              { audioLanguageCodes: { has: language } },
            ],
          },
        },
      ],
    });
  }
  if (country) {
    criteria.push({
      OR: [
        { movie: { productionCountryCodes: { has: country } } },
        { series: { originCountryCodes: { has: country } } },
      ],
    });
  }
  if (year !== undefined) {
    const january = new Date(0);
    january.setUTCFullYear(year, 0, 1);
    const nextJanuary = new Date(january);
    nextJanuary.setUTCFullYear(year + 1);
    criteria.push({
      OR: [
        { primaryReleaseDate: { gte: january, lt: nextJanuary } },
        {
          primaryReleaseDate: null,
          partialReleaseDate: { path: ["year"], equals: year },
        },
      ],
    });
  }
  if (platformSlug) {
    criteria.push({
      OR: [
        { gamePlatforms: { some: { platform: { slug: platformSlug } } } },
        {
          game: {
            is: {
              versions: {
                some: {
                  ...publicCatalogueVisibility,
                  platforms: { some: { platform: { slug: platformSlug } } },
                },
              },
            },
          },
        },
      ],
    });
  }
  return {
    ...visibleTitlesOfKind(kind),
    ...(isAnime !== undefined && { isAnime }),
    ...(ageRating && { normalizedAgeRating: ageRating }),
    ...(genreId && {
      genres: { some: { genre: { id: genreId, status: "ACTIVE" } } },
    }),
    ...(categoryId && {
      keywords: { some: { keyword: { id: categoryId, status: "ACTIVE" } } },
    }),
    ...(franchiseId && {
      franchises: { some: { franchiseId, franchise: { archivedAt: null } } },
    }),
    AND: criteria,
  };
}

async function readBrowsePage(
  db: Pick<PrismaClient, "title">,
  filters: BrowseFilters,
) {
  const { page, pageSize, sort } = filters;
  const where = browseWhere(filters);
  const total = await db.title.count({ where });
  const rows = await db.title.findMany({
    where,
    orderBy: [browseOrder[sort], { id: "asc" }],
    ...pageWindow(filters),
    select: cardSelect,
  });
  return { items: rows.map(toCard), total, page, pageSize };
}

export function browsePublicCatalogue(
  db: PrismaClient,
  input: PublicBrowseInput = {},
) {
  const filters = browseInput.parse(input);
  return db.$transaction((tx) => readBrowsePage(tx, filters), {
    isolationLevel: "RepeatableRead",
  });
}

const upcomingWindowSchema = z.enum([
  "week",
  "month",
  "quarter",
  "year",
  "all",
]);
export type UpcomingWindow = z.infer<typeof upcomingWindowSchema>;

export function parseUpcomingWindow(
  raw?: string | string[] | null,
): UpcomingWindow {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  const parsed = upcomingWindowSchema.safeParse(value);
  return parsed.success ? parsed.data : "all";
}

export function getUpcomingWindowEnd(
  window: UpcomingWindow,
  today: Date,
): Date | null {
  if (window === "all") return null;
  const end = new Date(today);
  if (window === "week") {
    end.setUTCDate(end.getUTCDate() + 7);
    return end;
  }
  if (window === "month") {
    end.setUTCDate(end.getUTCDate() + 30);
    return end;
  }
  if (window === "quarter") {
    end.setUTCDate(end.getUTCDate() + 90);
    return end;
  }
  return new Date(Date.UTC(today.getUTCFullYear(), 11, 31));
}

const homepageInput = z.strictObject({
  focus: z.enum(["all", "games", "screen"]).default("all"),
  limit: z.number().int().min(1).max(24).default(12),
  upcomingWindow: upcomingWindowSchema.default("all"),
});
export type PublicHomepageInput = z.input<typeof homepageInput>;

const interestedEntriesWhere: Prisma.LibraryEntryWhereInput = {
  OR: [
    { status: "WANT_TO_PLAY", title: { type: "GAME" } },
    { status: "INTERESTED_IN", title: { type: { in: ["MOVIE", "SERIES"] } } },
  ],
};

export async function readPublicHomepage(
  db: Pick<PrismaClient, "title">,
  input: PublicHomepageInput = {},
  now = new Date(),
) {
  const { focus, limit, upcomingWindow } = homepageInput.parse(input);
  const today = new Date(now.toISOString().slice(0, 10));
  const recentStart = new Date(today);
  recentStart.setUTCDate(today.getUTCDate() - 90);
  const upcomingEnd = getUpcomingWindowEnd(upcomingWindow, today);
  const where: Prisma.TitleWhereInput = {
    ...publicCatalogueVisibility,
    ...(focus === "games" && { type: "GAME" }),
    ...(focus === "screen" && { type: { in: ["MOVIE", "SERIES"] } }),
  };
  const [recent, upcomingCandidates] = await Promise.all([
    db.title.findMany({
      where: { ...where, primaryReleaseDate: { gte: recentStart, lte: today } },
      orderBy: [{ primaryReleaseDate: "desc" }, { id: "asc" }],
      take: limit,
      select: posterCardSelect,
    }),
    db.title.findMany({
      where: {
        ...where,
        primaryReleaseDate: {
          gt: today,
          ...(upcomingEnd && { lte: upcomingEnd }),
        },
      },
      orderBy: [{ primaryReleaseDate: "asc" }, { id: "asc" }],
      take: Math.max(limit * 4, 48),
      select: {
        ...posterCardSelect,
        _count: {
          select: {
            libraryEntries: { where: interestedEntriesWhere },
          },
        },
      },
    }),
  ]);
  const upcoming = [...upcomingCandidates]
    .sort((a, b) => {
      const interestDiff = b._count.libraryEntries - a._count.libraryEntries;
      if (interestDiff !== 0) return interestDiff;
      const aDate = a.primaryReleaseDate?.getTime() ?? 0;
      const bDate = b.primaryReleaseDate?.getTime() ?? 0;
      if (aDate !== bDate) return aDate - bDate;
      return a.id.localeCompare(b.id);
    })
    .slice(0, limit);
  const discover = await db.title.findMany({
    where: {
      ...where,
      id: { notIn: [...recent, ...upcoming].map(({ id }) => id) },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: limit,
    select: posterCardSelect,
  });
  // The public catalogue has no user hype signal yet.
  const hyped: PublicCataloguePoster[] = [];
  return {
    recentlyReleased: recent.map(toPosterCard),
    comingSoon: upcoming.map((row) => ({
      ...toPosterCard(row),
      interestedCount: row._count.libraryEntries,
    })),
    discoverMore: discover.map(toPosterCard),
    hyped,
  };
}

const directoryInput = pageInput.extend({
  pageSize: z.number().int().min(1).max(200).default(150),
  query: queryText.optional(),
  kind: titleKind.optional(),
});
export type PublicDirectoryInput = z.input<typeof directoryInput>;
const termSelect = { id: true, name: true, slug: true } as const;
const termOrder = [{ name: "asc" }, { id: "asc" }] as const;

export async function listPublicGenres(
  db: Pick<PrismaClient, "genre">,
  input: PublicDirectoryInput = {},
) {
  const { query, kind, ...page } = directoryInput.parse(input);
  const titles = { title: visibleTitlesOfKind(kind) };
  const rows = await db.genre.findMany({
    where: {
      status: "ACTIVE",
      titles: { some: titles },
      ...(query && {
        OR: [{ name: textMatch(query) }, { slug: textMatch(query) }],
      }),
    },
    orderBy: [...termOrder],
    ...pageWindow(page),
    select: {
      ...termSelect,
      _count: { select: { titles: { where: titles } } },
    },
  });
  return rows.map(({ _count, ...genre }) => ({
    ...genre,
    titleCount: _count.titles,
  }));
}

const categoryInput = directoryInput.extend({
  categoryType: z.enum(["THEME", "TAG", "KEYWORD"]).optional(),
});
export type PublicCategoryDirectoryInput = z.input<typeof categoryInput>;
type CategoryType = NonNullable<PublicCategoryDirectoryInput["categoryType"]>;
const categoryFilters = {
  THEME: { OR: [{ type: "THEME" }, { type: "KEYWORD", group: "THEME" }] },
  TAG: { type: "TAG" },
  KEYWORD: {
    type: "KEYWORD",
    OR: [{ group: null }, { group: { not: "THEME" } }],
  },
} as const satisfies Record<CategoryType, Prisma.KeywordWhereInput>;

export async function listPublicCategories(
  db: Pick<PrismaClient, "keyword">,
  input: PublicCategoryDirectoryInput = {},
) {
  const { query, kind, categoryType, ...page } = categoryInput.parse(input);
  const titles = { title: visibleTitlesOfKind(kind) };
  const rows = await db.keyword.findMany({
    where: {
      status: "ACTIVE",
      titles: { some: titles },
      AND: [
        ...(categoryType ? [categoryFilters[categoryType]] : []),
        ...(query
          ? [{ OR: [{ name: textMatch(query) }, { slug: textMatch(query) }] }]
          : []),
      ],
    },
    orderBy: [...termOrder],
    ...pageWindow(page),
    select: {
      ...termSelect,
      type: true,
      group: true,
      _count: { select: { titles: { where: titles } } },
    },
  });
  const groups = new Map<
    string,
    {
      id: string;
      name: string;
      slug: string;
      type: CategoryType;
      group: (typeof rows)[number]["group"];
      titleCount: number;
    }[]
  >();
  for (const { type, _count, ...row } of rows) {
    const first = row.name
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .charAt(0)
      .toUpperCase();
    const letter = /^[A-Z]$/.test(first) ? first : "#";
    const items = groups.get(letter) ?? [];
    items.push({
      ...row,
      type: type === "KEYWORD" && row.group === "THEME" ? "THEME" : type,
      titleCount: _count.titles,
    });
    groups.set(letter, items);
  }
  return [...groups]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([letter, items]) => ({ letter, items }));
}

async function readFranchises(
  db: Pick<PrismaClient, "franchise" | "titleFranchise">,
  where: Prisma.FranchiseWhereInput,
  title: Prisma.TitleWhereInput,
  page: Page,
) {
  const rows = await db.franchise.findMany({
    where: { ...where, archivedAt: null, titles: { some: { title } } },
    orderBy: [...termOrder],
    ...pageWindow(page),
    select: {
      id: true,
      name: true,
      type: true,
      coverObjectKey: true,
    },
  });
  if (rows.length === 0) return [];
  const franchiseIds = rows.map(({ id }) => id);
  const counts = new Map<string, { total: number; kinds: TitleKind[] }>();
  for (const kind of [...titleKind.options].sort()) {
    const groups = await db.titleFranchise.groupBy({
      by: ["franchiseId"],
      where: {
        franchiseId: { in: franchiseIds },
        title: { AND: [title, { type: kind }] },
      },
      _count: { _all: true },
    });
    for (const { franchiseId, _count } of groups) {
      const count = counts.get(franchiseId) ?? { total: 0, kinds: [] };
      count.total += _count._all;
      count.kinds.push(kind);
      counts.set(franchiseId, count);
    }
  }
  return rows.map(({ coverObjectKey, ...franchise }) => {
    const count = counts.get(franchise.id);
    return {
      ...franchise,
      artworkUrl: getFranchiseCoverUrl({ id: franchise.id, coverObjectKey }),
      titleCount: count?.total ?? 0,
      kinds: count?.kinds ?? [],
    };
  });
}

export function listPublicFranchises(
  db: PrismaClient,
  input: PublicDirectoryInput = {},
) {
  const { query, kind, ...page } = directoryInput.parse(input);
  return db.$transaction(
    (tx) =>
      readFranchises(
        tx,
        query ? { name: textMatch(query) } : {},
        visibleTitlesOfKind(kind),
        page,
      ),
    { isolationLevel: "RepeatableRead" },
  );
}

export const franchiseTitleFilters = pageInput.extend({
  query: queryText.default(""),
  kind: z
    .enum(["all", "GAME", "screen", "MOVIE", "SERIES", "ANIME"])
    .default("all"),
  sort: z
    .enum(["order", "name", "release-asc", "release-desc"])
    .default("order"),
  hideCompleted: z.boolean().default(false),
});
export type FranchiseTitleFilters = z.input<typeof franchiseTitleFilters>;
export type FranchiseViewer = { user: { id: string; status: string } } | null;

export async function findPublicFranchise(
  db: PrismaClient,
  franchiseId: string,
  input: FranchiseTitleFilters = {},
  viewer: FranchiseViewer = null,
) {
  if (!canonicalIdSchema.safeParse(franchiseId).success) return null;
  const {
    page: requested,
    pageSize,
    query,
    kind,
    sort,
    hideCompleted,
  } = franchiseTitleFilters.parse(input);
  const user = viewer?.user;
  const viewerId =
    user?.status === "ACTIVE" || user?.status === "RESTRICTED"
      ? user.id
      : undefined;
  return db.$transaction(
    async (tx) => {
      const [franchise] = await readFranchises(
        tx,
        { id: franchiseId },
        publicCatalogueVisibility,
        { page: 1, pageSize: 1 },
      );
      if (!franchise) return null;
      const title = {
        ...publicCatalogueVisibility,
        ...(query && matchingTitles(query)),
        ...(kind === "ANIME"
          ? { isAnime: true }
          : kind === "screen"
            ? { type: { in: ["MOVIE", "SERIES"] } }
            : kind !== "all"
              ? { type: kind }
              : {}),
        ...(hideCompleted &&
          viewerId && {
            libraryEntries: {
              none: {
                userId: viewerId,
                status: { in: ["WATCHED", "COMPLETED"] },
              },
            },
          }),
      } satisfies Prisma.TitleWhereInput;
      const where = { franchiseId, title };
      const total = await tx.titleFranchise.count({ where });
      const page = Math.min(
        requested,
        Math.max(1, Math.ceil(total / pageSize)),
      );
      const orderBy: Prisma.TitleFranchiseOrderByWithRelationInput[] =
        sort === "order"
          ? franchiseMemberOrder
          : sort === "name"
            ? [{ title: { title: "asc" } }, { titleId: "asc" }]
            : [
                {
                  title: {
                    primaryReleaseDate: {
                      sort: sort === "release-asc" ? "asc" : "desc",
                      nulls: "last",
                    },
                  },
                },
                { title: { title: "asc" } },
                { titleId: "asc" },
              ];
      const members = await tx.titleFranchise.findMany({
        where,
        orderBy,
        ...pageWindow({ page, pageSize }),
        select: { title: { select: cardSelect } },
      });
      const details = await tx.franchise.findUniqueOrThrow({
        where: { id: franchiseId },
        select: { description: true },
      });
      return {
        ...franchise,
        description: details.description,
        titles: {
          page,
          pageSize,
          total,
          items: members.map(({ title }) => toCard(title)),
        },
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export const publicSearchSchema = z.strictObject({
  query: queryText,
  limit: z.number().int().min(1).max(30).default(10),
});
export type PublicSearchInput = z.input<typeof publicSearchSchema>;

export async function searchPublicCatalogue(
  db: Pick<PrismaClient, "title" | "person">,
  input: PublicSearchInput,
  scope: "all" | "titles" | "people" = "all",
) {
  const { query, limit } = publicSearchSchema.parse(input);
  const text = query ? textMatch(query) : null;
  const [titles, people] = query
    ? await Promise.all([
        scope !== "people"
          ? db.title.findMany({
              where: { ...publicCatalogueVisibility, ...matchingTitles(query) },
              orderBy: [{ title: "asc" }, { id: "asc" }],
              take: limit,
              select: {
                ...cardSelect,
                game: {
                  select: {
                    versions: {
                      where: { ...publicCatalogueVisibility, name: text! },
                      orderBy: [{ name: "asc" }, { id: "asc" }],
                      take: 3,
                      select: { id: true, name: true },
                    },
                    editions: {
                      where: { ...publicCatalogueVisibility, name: text! },
                      orderBy: [{ name: "asc" }, { id: "asc" }],
                      take: 3,
                      select: { id: true, name: true },
                    },
                    addOns: {
                      where: { ...publicCatalogueVisibility, name: text! },
                      orderBy: [{ name: "asc" }, { id: "asc" }],
                      take: 3,
                      select: { id: true, name: true },
                    },
                  },
                },
              },
            })
          : [],
        scope !== "titles"
          ? db.person.findMany({
              where: {
                name: text!,
                credits: { some: { title: publicCatalogueVisibility } },
              },
              orderBy: [...termOrder],
              take: limit,
              select: {
                id: true,
                name: true,
                media: {
                  where: { visibility: "PUBLIC", purpose: "PERSON_IMAGE" },
                  select: titlePosterSelect,
                },
              },
            })
          : [],
      ])
    : [[], []];
  return {
    titles: titles.map(({ game, ...row }) => {
      const matchedContent = game
        ? [
            ...game.versions.map((v) => ({
              kind: "VERSION" as const,
              id: v.id,
              name: v.name,
            })),
            ...game.editions.map((e) => ({
              kind: "EDITION" as const,
              id: e.id,
              name: e.name,
            })),
            ...game.addOns.map((a) => ({
              kind: "ADD_ON" as const,
              id: a.id,
              name: a.name,
            })),
          ]
        : [];
      return {
        ...toCard(row),
        ...(matchedContent.length > 0 && { matchedContent }),
      };
    }),
    people: people.map(({ id, name, media }) => ({
      id,
      name,
      imageUrl: optimizedArtworkUrl(media[0], id, "PERSON_IMAGE"),
    })),
  };
}
