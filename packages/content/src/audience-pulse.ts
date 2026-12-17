import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import { lockVerifiedAccount } from "@townhawll/auth/account-enforcement";
import { requireVerifiedUser } from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import type {
  PrismaClient,
  RatingCategory,
} from "@townhawll/db/runtime-client";
import { z } from "zod";

import {
  findTitleSeason,
  canEngageWithSeason,
  visibleEngagementTitleWhere,
} from "./season-engagement.ts";
import { canonicalIdSchema } from "./contracts.ts";
import { publicCatalogueVisibility } from "./public-catalogue.ts";
import {
  canEngageWithTitle,
  titleEngagementSelect,
} from "./public-catalogue-policy.ts";

export const audiencePulseCategories = [
  { category: "TOP_OF_THE_LINE", label: "Top of the Line", colour: "#008CFF" },
  { category: "HOOKED", label: "Hooked", colour: "#FFCF33" },
  { category: "ON_EDGE", label: "On Edge", colour: "#FF7133" },
  { category: "TRAIN_WRECK", label: "Train Wreck", colour: "#E62965" },
] as const satisfies readonly {
  category: RatingCategory;
  label: string;
  colour: string;
}[];

export function ratingBadge(category: RatingCategory | undefined) {
  return (
    audiencePulseCategories.find((entry) => entry.category === category) ?? null
  );
}

const ratingInput = z.strictObject({
  titleId: canonicalIdSchema,
  seasonId: canonicalIdSchema.optional(),
  category: z.enum(audiencePulseCategories.map(({ category }) => category)),
});
export type SetTitleRatingInput = z.input<typeof ratingInput>;

export type AudiencePulseCategory = (typeof audiencePulseCategories)[number] & {
  votes: number;
  percentage: number;
};

export interface AudiencePulse {
  titleId: string;
  totalVotes: number;
  categories: AudiencePulseCategory[];
  dominant: AudiencePulseCategory | null;
  tiedCategories: AudiencePulseCategory[];
  viewerRating: RatingCategory | null;
  seasonId?: string;
}

export interface ViewerTitleRating {
  titleId: string;
  category: RatingCategory | null;
}

export class RatingOperationError extends Error {
  override name = "RatingOperationError";

  constructor(
    readonly code:
      "TITLE_NOT_AVAILABLE" | "TITLE_NOT_RELEASED" | "RATE_LIMITED",
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

type Session = Parameters<typeof requireVerifiedUser>[0];

function findPublicTitle(db: Pick<PrismaClient, "title">, titleId: string) {
  return db.title.findUnique({
    where: { id: titleId, ...publicCatalogueVisibility },
    select: titleEngagementSelect,
  });
}

async function viewerRating(
  db: Pick<PrismaClient, "rating">,
  session: Session,
  titleId: string,
  seasonKey = "",
) {
  const user = session?.user;
  if (user?.status !== "ACTIVE" && user?.status !== "RESTRICTED") return null;
  const rating = await db.rating.findUnique({
    where: {
      userId_titleId_seasonKey: { userId: user.id, titleId, seasonKey },
      user: publicAccountWhere(),
    },
    select: { category: true },
  });
  return rating?.category ?? null;
}

async function distribution(
  db: Pick<PrismaClient, "rating">,
  titleId: string,
  viewerRating: RatingCategory | null,
  seasonKey = "",
): Promise<AudiencePulse> {
  const groups = await db.rating.groupBy({
    by: ["category"],
    where: { titleId, seasonKey },
    _count: { _all: true },
  });
  const totalVotes = groups.reduce((total, row) => total + row._count._all, 0);
  const counts = new Map(groups.map((row) => [row.category, row._count._all]));
  const highest = Math.max(0, ...counts.values());
  const categories = audiencePulseCategories.map((category) => {
    const votes = counts.get(category.category) ?? 0;
    return {
      ...category,
      votes,
      // Round each share to two decimals while keeping its exact vote count.
      percentage: totalVotes
        ? Math.round((votes * 10_000) / totalVotes) / 100
        : 0,
    };
  });
  const leaders = highest
    ? categories.filter(({ votes }) => votes === highest)
    : [];
  return {
    titleId,
    ...(seasonKey && { seasonId: seasonKey }),
    totalVotes,
    categories,
    dominant: leaders.length === 1 ? leaders[0]! : null,
    tiedCategories: leaders.length > 1 ? leaders : [],
    viewerRating,
  };
}

export async function getAudiencePulse(
  db: PrismaClient,
  rawTitleId: string,
  session: Session = null,
  rawSeasonId?: string,
): Promise<AudiencePulse | null> {
  const titleId = canonicalIdSchema.parse(rawTitleId);
  const seasonKey = canonicalIdSchema.optional().parse(rawSeasonId) ?? "";
  return db.$transaction(
    async (tx) => {
      if (
        !(await tx.title.findUnique({
          where: visibleEngagementTitleWhere(titleId, seasonKey),
          select: { id: true },
        }))
      )
        return null;
      return distribution(
        tx,
        titleId,
        await viewerRating(tx, session, titleId, seasonKey),
        seasonKey,
      );
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function getViewerTitleRating(
  db: PrismaClient,
  session: Session,
  rawTitleId: string,
): Promise<ViewerTitleRating | null> {
  const titleId = canonicalIdSchema.parse(rawTitleId);
  return db.$transaction(
    async (tx) => {
      if (
        !(await tx.title.findUnique({
          where: visibleEngagementTitleWhere(titleId),
          select: { id: true },
        }))
      )
        return null;
      return { titleId, category: await viewerRating(tx, session, titleId) };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

async function writeRating(
  db: PrismaClient,
  userId: string,
  titleId: string,
  category: RatingCategory | null,
  seasonId?: string,
): Promise<AudiencePulse> {
  const limit = await takeRateLimit({
    namespace: "audience-pulse:mutation",
    signal: userId,
    limit: 30,
    windowSeconds: 60,
  });
  if (!limit.allowed) {
    throw new RatingOperationError(
      "RATE_LIMITED",
      "Too many rating changes. Try again shortly.",
      limit.retryAfterSeconds,
    );
  }

  return db.$transaction(async (tx) => {
    await lockVerifiedAccount(
      tx,
      userId,
      category === null ? "legacy-cleanup" : "community",
    );

    // Catalogue lifecycle changes take an exclusive lock on this title.
    await tx.$queryRaw`SELECT id FROM titles WHERE id = ${titleId} FOR SHARE`;
    const title = await findPublicTitle(tx, titleId);
    if (!title) {
      throw new RatingOperationError(
        "TITLE_NOT_AVAILABLE",
        "This title is unavailable.",
      );
    }
    const season = seasonId
      ? await findTitleSeason(tx, titleId, seasonId, true)
      : null;
    if (seasonId && !season)
      throw new RatingOperationError(
        "TITLE_NOT_AVAILABLE",
        "This season is unavailable.",
      );
    if (
      category !== null &&
      !(season ? canEngageWithSeason(title, season) : canEngageWithTitle(title))
    )
      throw new RatingOperationError(
        "TITLE_NOT_RELEASED",
        "Ratings open when this title is released.",
      );

    const seasonKey = seasonId ?? "";
    const where = { userId_titleId_seasonKey: { userId, titleId, seasonKey } };
    if (category === null) {
      await tx.rating.deleteMany({ where: { userId, titleId, seasonKey } });
    } else {
      const current = await tx.rating.findUnique({
        where,
        select: { category: true },
      });
      if (current?.category !== category) {
        await tx.rating.upsert({
          where,
          create: {
            userId,
            titleId,
            category,
            seasonKey,
            seasonId: seasonId ?? null,
          },
          update: { category },
        });
      }
    }
    return distribution(tx, titleId, category, seasonKey);
  });
}

export function setTitleRating(
  db: PrismaClient,
  session: Session,
  input: SetTitleRatingInput,
) {
  const { id } = requireVerifiedUser(session);
  const { titleId, category, seasonId } = ratingInput.parse(input);
  return writeRating(db, id, titleId, category, seasonId);
}

export function removeTitleRating(
  db: PrismaClient,
  session: Session,
  titleId: string,
  seasonId?: string,
) {
  const { id } = requireVerifiedUser(session);
  return writeRating(
    db,
    id,
    canonicalIdSchema.parse(titleId),
    null,
    canonicalIdSchema.optional().parse(seasonId),
  );
}
