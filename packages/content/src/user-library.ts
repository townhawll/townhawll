import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import { lockVerifiedAccount } from "@townhawll/auth/account-enforcement";
import { requireVerifiedUser } from "@townhawll/auth/guards";
import type {
  LibraryStatus,
  Prisma,
  PrismaClient,
} from "@townhawll/db/runtime-client";
import { z } from "zod";

import { canonicalIdSchema } from "./contracts.ts";
import {
  cardSelect,
  publicCatalogueVisibility,
  readCatalogueRelease,
  toCard,
} from "./public-catalogue.ts";
import { matchingTitles } from "./public-discovery.ts";
import { ratingBadge } from "./rating-display.ts";
import { recordSeasonWatched } from "./season-engagement.ts";

type Session = Parameters<typeof requireVerifiedUser>[0];
const gameStatuses = [
  "PLAYING",
  "COMPLETED",
  "WANT_TO_PLAY",
  "ABANDONED",
] as const;
const statusSchema = z.enum([...gameStatuses, "INTERESTED_IN", "WATCHED"]);
export { statusSchema as libraryStatusSchema };
const statusInput = z.strictObject({
  titleId: canonicalIdSchema,
  status: statusSchema.nullable(),
});
const ownershipInput = z.strictObject({
  titleId: canonicalIdSchema,
  owned: z.boolean(),
});
const listSortSchema = z.enum(["updated", "added", "title", "release"]);
const listInput = z.strictObject({
  query: z.string().trim().max(150).optional(),
  kind: z.enum(["GAME", "MOVIE", "SERIES"]).optional(),
  status: statusSchema.nullable().optional(),
  owned: z.boolean().optional(),
  sort: listSortSchema.default("updated"),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(24),
});

export type SetLibraryStatusInput = z.input<typeof statusInput>;
export type SetGameOwnershipInput = z.input<typeof ownershipInput>;
export type ListUserLibraryInput = z.input<typeof listInput>;

export class LibraryOperationError extends Error {
  override name = "LibraryOperationError";

  constructor(
    readonly code:
      | "TITLE_NOT_AVAILABLE"
      | "INCOMPATIBLE_STATUS"
      | "INVALID_RELEASE_STATE"
      | "OWNERSHIP_GAME_ONLY",
    message: string,
  ) {
    super(message);
  }
}

const libraryTitleSelect = {
  id: true,
  type: true,
  primaryReleaseDate: true,
  partialReleaseDate: true,
  movie: { select: { status: true } },
  series: { select: { status: true } },
} satisfies Prisma.TitleSelect;
type LibraryTitle = Prisma.TitleGetPayload<{
  select: typeof libraryTitleSelect;
}>;
const entryStateSelect = { status: true, owned: true } as const;
type EntryState = Prisma.LibraryEntryGetPayload<{
  select: typeof entryStateSelect;
}>;

export function libraryCardTitleSelect(userId: string) {
  return {
    ...cardSelect,
    ratings: { where: { userId, seasonKey: "" }, select: { category: true } },
  } satisfies Prisma.TitleSelect;
}

export function toLibraryCardTitle(
  title: Prisma.TitleGetPayload<{
    select: ReturnType<typeof libraryCardTitleSelect>;
  }>,
) {
  return {
    title: toCard(title),
    rating: ratingBadge(title.ratings[0]?.category),
  };
}

function releaseState(title: Omit<LibraryTitle, "id">, now: Date) {
  const release = readCatalogueRelease(
    title.primaryReleaseDate,
    title.partialReleaseDate,
  );
  if (release?.precision === "DAY") {
    return release.date <= now.toISOString().slice(0, 10)
      ? "RELEASED"
      : "UNRELEASED";
  }
  if (!release) return "UNKNOWN";

  // A partial date only resolves the state once the whole period has passed
  // or when the period is still entirely in the future.
  const firstMonth =
    release.precision === "MONTH"
      ? release.month
      : release.precision === "QUARTER"
        ? (release.quarter - 1) * 3 + 1
        : 1;
  const lastMonth =
    release.precision === "YEAR"
      ? 12
      : release.precision === "QUARTER"
        ? firstMonth + 2
        : firstMonth;
  const currentMonth = now.getUTCFullYear() * 12 + now.getUTCMonth() + 1;
  if (currentMonth > release.year * 12 + lastMonth) return "RELEASED";
  if (currentMonth < release.year * 12 + firstMonth) return "UNRELEASED";
  return "UNKNOWN";
}

function allowedStatuses(
  title: Omit<LibraryTitle, "id">,
  now: Date,
): readonly LibraryStatus[] {
  if (title.type === "GAME") return gameStatuses;
  const status =
    title.type === "MOVIE" ? title.movie?.status : title.series?.status;
  if (status === "RELEASED" || status === "RETURNING" || status === "ENDED")
    return ["WATCHED"];
  if (
    status === "PLANNED" ||
    status === "IN_PRODUCTION" ||
    status === "POST_PRODUCTION"
  )
    return ["INTERESTED_IN"];
  if (status === "CANCELED" && title.type === "MOVIE") return [];

  const release = releaseState(title, now);
  if (release === "RELEASED") return ["WATCHED"];
  if (release === "UNRELEASED" && status !== "CANCELED")
    return ["INTERESTED_IN"];
  return [];
}

/** Record a new, eligible contribution inside its existing transaction. */
export async function trackLibraryFromEngagement(
  tx: Pick<Prisma.TransactionClient, "libraryEntry" | "seasonWatch">,
  userId: string,
  titleId: string,
  title: Omit<LibraryTitle, "id">,
  now: Date,
  engagement: "rating" | "review",
  seasonId?: string,
) {
  if (seasonId) {
    await recordSeasonWatched(tx, userId, seasonId);
    return;
  }

  // Playing records game activity without inferring that the game is complete.
  const status = title.type === "GAME" ? "PLAYING" : "WATCHED";
  if (!allowedStatuses(title, now).includes(status)) return;
  const owned = title.type === "GAME" && engagement === "rating";
  const { count } = await tx.libraryEntry.createMany({
    data: { userId, titleId, status, statusSince: now, owned },
    skipDuplicates: true,
  });
  if (owned && count === 0) {
    await tx.libraryEntry.updateMany({
      where: { userId, titleId, owned: false },
      data: { owned: true },
    });
  }
}

function stateForTitle(
  title: LibraryTitle,
  entry: EntryState | undefined,
  now: Date,
) {
  return {
    titleId: title.id,
    status: entry?.status ?? null,
    owned: entry?.owned ?? false,
    canOwn: title.type === "GAME",
    allowedStatuses: allowedStatuses(title, now),
  };
}

export type TitleLibraryState = ReturnType<typeof stateForTitle>;

export async function getPublicTitleInterestCount(
  db: Pick<PrismaClient, "title">,
  titleId: string,
  now = new Date(),
) {
  const title = await db.title.findUnique({
    where: {
      ...publicCatalogueVisibility,
      id: canonicalIdSchema.parse(titleId),
    },
    select: {
      ...libraryTitleSelect,
      game: { select: { releaseStatus: true } },
      _count: {
        select: {
          libraryEntries: {
            where: {
              OR: [
                { status: "WANT_TO_PLAY", title: { type: "GAME" } },
                {
                  status: "INTERESTED_IN",
                  title: { type: { in: ["MOVIE", "SERIES"] } },
                },
              ],
              user: {
                ...publicAccountWhere(now),
                emailVerified: { not: null },
                profile: { activityPublic: true },
              },
            },
          },
        },
      },
    },
  });
  if (!title) return null;
  if (title.type !== "GAME")
    return allowedStatuses(title, now).includes("INTERESTED_IN")
      ? title._count.libraryEntries
      : null;
  const release = releaseState(title, now);
  const gameReleaseStatus = title.game?.releaseStatus ?? "UNKNOWN";
  const isUpcomingGame =
    release !== "RELEASED" &&
    (gameReleaseStatus === "UPCOMING" ||
      gameReleaseStatus === "DELAYED" ||
      (gameReleaseStatus === "UNKNOWN" && release === "UNRELEASED"));
  return isUpcomingGame ? title._count.libraryEntries : null;
}

export async function getTitleLibraryState(
  db: Pick<PrismaClient, "title">,
  session: Session,
  titleId: string,
): Promise<TitleLibraryState | null> {
  const { id: userId } = requireVerifiedUser(session);
  const id = canonicalIdSchema.parse(titleId);
  const title = await db.title.findUnique({
    where: { ...publicCatalogueVisibility, id },
    select: {
      ...libraryTitleSelect,
      libraryEntries: {
        where: { userId, user: publicAccountWhere() },
        select: entryStateSelect,
      },
    },
  });
  return title
    ? stateForTitle(title, title.libraryEntries[0], new Date())
    : null;
}

async function writeLibraryState(
  db: PrismaClient,
  userId: string,
  input: SetLibraryStatusInput | SetGameOwnershipInput,
): Promise<TitleLibraryState> {
  const { titleId } = input;
  return db.$transaction(async (tx) => {
    await lockVerifiedAccount(tx, userId);

    // The catalogue editor locks the same title before changing its lifecycle or release metadata.
    await tx.$queryRaw`SELECT id FROM titles WHERE id = ${titleId} FOR SHARE`;
    const title = await tx.title.findUnique({
      where: { ...publicCatalogueVisibility, id: titleId },
      select: libraryTitleSelect,
    });
    if (!title)
      throw new LibraryOperationError(
        "TITLE_NOT_AVAILABLE",
        "This title is unavailable.",
      );

    const now = new Date();
    if ("owned" in input && title.type !== "GAME") {
      throw new LibraryOperationError(
        "OWNERSHIP_GAME_ONLY",
        "Ownership is available for games.",
      );
    }
    if ("status" in input && input.status !== null) {
      const isGameStatus = gameStatuses.some(
        (status) => status === input.status,
      );
      if (isGameStatus !== (title.type === "GAME")) {
        throw new LibraryOperationError(
          "INCOMPATIBLE_STATUS",
          "This status does not apply to this title type.",
        );
      }
      if (!allowedStatuses(title, now).includes(input.status)) {
        throw new LibraryOperationError(
          "INVALID_RELEASE_STATE",
          "This status is unavailable for the title's release state.",
        );
      }
    }

    const where = { userId_titleId: { userId, titleId } };
    const current = await tx.libraryEntry.findUnique({
      where,
      select: entryStateSelect,
    });
    const status = "status" in input ? input.status : (current?.status ?? null);
    const owned = "owned" in input ? input.owned : (current?.owned ?? false);
    if (status === null && !owned) {
      if (current) await tx.libraryEntry.delete({ where });
    } else if (!current) {
      await tx.libraryEntry.create({
        data: {
          userId,
          titleId,
          status,
          owned,
          statusSince: status === null ? null : now,
        },
      });
    } else if (current.status !== status || current.owned !== owned) {
      await tx.libraryEntry.update({
        where,
        data: {
          status,
          owned,
          ...(current.status !== status && {
            statusSince: status === null ? null : now,
          }),
        },
      });
    }
    return stateForTitle(title, { status, owned }, now);
  });
}

export function setLibraryStatus(
  db: PrismaClient,
  session: Session,
  input: SetLibraryStatusInput,
) {
  const { id } = requireVerifiedUser(session);
  return writeLibraryState(db, id, statusInput.parse(input));
}

export function setGameOwnership(
  db: PrismaClient,
  session: Session,
  input: SetGameOwnershipInput,
) {
  const { id } = requireVerifiedUser(session);
  return writeLibraryState(db, id, ownershipInput.parse(input));
}

export async function listUserLibrary(
  db: PrismaClient,
  session: Session,
  input: ListUserLibraryInput = {},
  includeKindCounts = false,
) {
  const { id: userId } = requireVerifiedUser(session);
  const { query, kind, status, owned, sort, page, pageSize } =
    listInput.parse(input);
  const orderBy: Prisma.LibraryEntryOrderByWithRelationInput[] =
    sort === "added"
      ? [{ createdAt: "desc" }, { titleId: "asc" }]
      : sort === "title"
        ? [{ title: { title: "asc" } }, { titleId: "asc" }]
        : sort === "release"
          ? [
              {
                title: { primaryReleaseDate: { sort: "desc", nulls: "last" } },
              },
              { updatedAt: "desc" },
              { titleId: "asc" },
            ]
          : [{ updatedAt: "desc" }, { titleId: "asc" }];
  const owner = {
    userId,
    user: publicAccountWhere(),
  };
  const visible = {
    ...owner,
    title: publicCatalogueVisibility,
  };
  const where: Prisma.LibraryEntryWhereInput = {
    ...visible,
    title: {
      ...publicCatalogueVisibility,
      ...(kind && { type: kind }),
      ...(query && matchingTitles(query)),
    },
    ...(status !== undefined && { status }),
    ...(owned !== undefined && { owned }),
  };

  return db.$transaction(
    async (tx) => {
      const total = await tx.libraryEntry.count({ where });
      const entries = await tx.libraryEntry.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          ...entryStateSelect,
          createdAt: true,
          updatedAt: true,
          title: { select: libraryCardTitleSelect(userId) },
        },
      });
      const groups = await tx.libraryEntry.groupBy({
        where: visible,
        by: ["status", "owned"],
        _count: { _all: true },
      });
      const kinds = includeKindCounts
        ? await tx.title.groupBy({
            by: ["type"],
            where: {
              ...publicCatalogueVisibility,
              libraryEntries: { some: owner },
            },
            _count: { _all: true },
          })
        : [];
      const counts = {
        total: 0,
        owned: 0,
        byStatus: {
          PLAYING: 0,
          COMPLETED: 0,
          WANT_TO_PLAY: 0,
          ABANDONED: 0,
          INTERESTED_IN: 0,
          WATCHED: 0,
        } satisfies Record<LibraryStatus, number>,
      };
      const byKind = { GAME: 0, MOVIE: 0, SERIES: 0 };
      for (const { type, _count } of kinds) byKind[type] = _count._all;
      for (const group of groups) {
        counts.total += group._count._all;
        if (group.owned) counts.owned += group._count._all;
        if (group.status !== null)
          counts.byStatus[group.status] += group._count._all;
      }

      return {
        items: entries.map(({ title, createdAt, updatedAt, ...entry }) => ({
          ...entry,
          ...toLibraryCardTitle(title),
          createdAt: createdAt.toISOString(),
          updatedAt: updatedAt.toISOString(),
        })),
        total,
        page,
        pageSize,
        counts: { ...counts, ...(includeKindCounts && { byKind }) },
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
