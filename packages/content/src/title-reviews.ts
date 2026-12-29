import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import { lockVerifiedAccount } from "@townhawll/auth/account-enforcement";
import { requireVerifiedUser } from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import { createNotification } from "@townhawll/db/notification-delivery";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import {
  hasBlockingRelationship,
  lockBlockingPair,
} from "@townhawll/db/user-blocking";
import { resolveProfileAvatarUrl } from "@townhawll/profile/avatar";
import {
  getPublicProfilePath,
  publicProfileVisibility,
} from "@townhawll/profile/public-profile";
import { z } from "zod";

import { ratingBadge } from "./rating-display.ts";
import {
  findTitleSeason,
  canEngageWithSeason,
  visibleEngagementTitleWhere,
} from "./season-engagement.ts";
import { canonicalIdSchema } from "./contracts.ts";
import {
  canEngageWithTitle,
  titleEngagementSelect,
} from "./public-catalogue-policy.ts";
import { publicCatalogueVisibility } from "./public-catalogue.ts";
import { trackLibraryFromEngagement } from "./user-library.ts";

export const reviewTextLimit = 1_000;
const pageSize = 10;
const reviewInput = z.strictObject({
  titleId: canonicalIdSchema,
  seasonId: canonicalIdSchema.optional(),
  text: z.string().trim().min(1).max(reviewTextLimit),
  spoiler: z.boolean(),
});
const reviewQuery = z.strictObject({
  page: z.number().int().min(1).max(100_000).default(1),
  sort: z.enum(["newest", "oldest", "most-helpful"]).default("newest"),
  showSpoilers: z.boolean().default(false),
});
export type TitleReviewInput = z.input<typeof reviewInput>;
export type TitleReviewQuery = z.input<typeof reviewQuery>;

export class ReviewOperationError extends Error {
  override name = "ReviewOperationError";
}

type Session = Parameters<typeof requireVerifiedUser>[0];
const profileWhere = (userId?: string) =>
  ({
    ...publicProfileVisibility(userId),
    username: { not: null },
    displayName: { not: null },
  }) satisfies Prisma.ProfileWhereInput;
const profileSelect = {
  username: true,
  avatarUrl: true,
  avatarObjectKey: true,
} as const;
const ownSelect = { id: true, text: true, spoiler: true } as const;

function viewerId(session: Session) {
  const user = session?.user;
  return user?.status === "ACTIVE" || user?.status === "RESTRICTED"
    ? user.id
    : undefined;
}

export const publicReviewWhere = (userId?: string) =>
  ({
    moderationHiddenAt: null,
    title: publicCatalogueVisibility,
    user: { profile: { is: profileWhere(userId) } },
  }) satisfies Prisma.ReviewWhereInput;

export function reviewHelpfulSelect(session: Session) {
  const userId = viewerId(session);
  return {
    _count: { select: { helpfulVotes: true } },
    helpfulVotes: {
      where: { userId: userId ?? "", user: publicAccountWhere() },
      take: userId ? 1 : 0,
      select: { userId: true },
    },
  } satisfies Prisma.ReviewSelect;
}

export function toReviewHelpfulState(
  row: Prisma.ReviewGetPayload<{
    select: ReturnType<typeof reviewHelpfulSelect>;
  }>,
) {
  return {
    helpfulCount: row._count.helpfulVotes,
    viewerHasVoted: row.helpfulVotes.length > 0,
  };
}

const helpfulVoteInput = z.strictObject({
  reviewId: canonicalIdSchema,
  enabled: z.boolean(),
});
export type ReviewHelpfulVoteInput = z.input<typeof helpfulVoteInput>;

export async function getReviewHelpfulState(
  db: PrismaClient,
  rawReviewId: string,
  session: Session = null,
) {
  const id = canonicalIdSchema.parse(rawReviewId);
  const review = await db.$transaction(
    (tx) =>
      tx.review.findUnique({
        where: { id, ...publicReviewWhere(viewerId(session)) },
        select: reviewHelpfulSelect(session),
      }),
    { isolationLevel: "RepeatableRead" },
  );
  return review ? toReviewHelpfulState(review) : null;
}

export async function setReviewHelpfulVote(
  db: PrismaClient,
  session: Session,
  input: ReviewHelpfulVoteInput,
) {
  const { id: userId } = requireVerifiedUser(session);
  const { reviewId, enabled } = helpfulVoteInput.parse(input);
  const rate = await takeRateLimit({
    namespace: "review-helpful:mutation",
    signal: userId,
    limit: 30,
    windowSeconds: 60,
  });
  if (!rate.allowed)
    throw new ReviewOperationError("Too many vote changes. Try again shortly.");

  return db.$transaction(async (tx) => {
    await lockVerifiedAccount(
      tx,
      userId,
      enabled ? "community" : "legacy-cleanup",
    );

    // Keep the title and review lifecycle checks stable until the vote commits.
    // Lock the title first, matching the order used for review edits and deletion.
    await tx.$queryRaw`
      SELECT titles.id FROM titles JOIN reviews ON reviews.title_id = titles.id
      WHERE reviews.id = ${reviewId} FOR SHARE OF titles
    `;
    await tx.$queryRaw`SELECT id FROM reviews WHERE id = ${reviewId} FOR SHARE`;
    const target = await tx.review.findUnique({
      where: { id: reviewId, ...publicReviewWhere() },
      select: { userId: true },
    });
    if (!target) throw new ReviewOperationError("This review is unavailable.");
    if (target.userId === userId)
      throw new ReviewOperationError("You cannot vote on your own review.");
    await lockBlockingPair(tx, userId, target.userId);
    if (await hasBlockingRelationship(tx, userId, target.userId))
      throw new ReviewOperationError("This review is unavailable.");

    const where = { userId, reviewId };
    if (enabled) {
      const { count } = await tx.reviewHelpfulVote.createMany({
        data: where,
        skipDuplicates: true,
      });
      if (count === 1)
        await createNotification(tx, {
          type: "REVIEW_LIKED",
          recipientId: target.userId,
          actorId: userId,
          reviewId,
        });
    } else await tx.reviewHelpfulVote.deleteMany({ where });
    return {
      helpfulCount: await tx.reviewHelpfulVote.count({ where: { reviewId } }),
      viewerHasVoted: enabled,
    };
  });
}

async function authorDetails(
  profile: Prisma.ProfileGetPayload<{ select: typeof profileSelect }>,
) {
  return {
    username: profile.username!,
    href: getPublicProfilePath(profile.username!),
    avatarUrl: await resolveProfileAvatarUrl(profile),
  };
}

export function reviewPresentation(
  row: { text: string; spoiler: boolean; createdAt: Date; updatedAt: Date },
  showSpoilers: boolean,
) {
  const hidden = row.spoiler && !showSpoilers;
  return {
    text: hidden ? null : row.text,
    spoilerPreview: hidden ? Array.from(row.text).slice(0, 180).join("") : null,
    spoiler: row.spoiler,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    edited: row.updatedAt > row.createdAt,
  };
}

export async function getViewerTitleReview(
  db: Pick<PrismaClient, "review">,
  session: Session,
  rawTitleId: string,
  seasonKey = "",
) {
  const titleId = canonicalIdSchema.parse(rawTitleId);
  const userId = viewerId(session);
  if (!userId) return null;
  return db.review.findUnique({
    where: {
      userId_titleId_seasonKey: { userId, titleId, seasonKey },
      user: publicAccountWhere(),
      moderationHiddenAt: null,
      title: publicCatalogueVisibility,
    },
    select: ownSelect,
  });
}

export async function getTitleReviews(
  db: PrismaClient,
  rawTitleId: string,
  session: Session = null,
  input: TitleReviewQuery = {},
  rawSeasonId?: string,
) {
  const titleId = canonicalIdSchema.parse(rawTitleId);
  const seasonKey = canonicalIdSchema.optional().parse(rawSeasonId) ?? "";
  const { page, sort, showSpoilers } = reviewQuery.parse(input);
  const userId = viewerId(session);
  const result = await db.$transaction(
    async (tx) => {
      if (
        !(await tx.title.findUnique({
          where: visibleEngagementTitleWhere(titleId, seasonKey),
          select: { id: true },
        }))
      )
        return null;
      const where = {
        titleId,
        seasonKey,
        ...publicReviewWhere(userId),
      } satisfies Prisma.ReviewWhereInput;
      const total = await tx.review.count({ where });
      const pageCount = Math.max(1, Math.ceil(total / pageSize));
      const currentPage = Math.min(page, pageCount);
      const direction = sort === "oldest" ? "asc" : "desc";
      const rows =
        total === 0
          ? []
          : await tx.review.findMany({
              where,
              orderBy: [
                ...(sort === "most-helpful"
                  ? [{ helpfulVotes: { _count: "desc" } } as const]
                  : []),
                { createdAt: direction },
                { id: direction },
              ],
              skip: (currentPage - 1) * pageSize,
              take: pageSize,
              select: {
                ...ownSelect,
                ...reviewHelpfulSelect(session),
                userId: true,
                createdAt: true,
                updatedAt: true,
                user: { select: { profile: { select: profileSelect } } },
              },
            });
      const profile = userId
        ? await tx.profile.findFirst({
            where: { ...profileWhere(), userId },
            select: profileSelect,
          })
        : null;
      const ownReview = userId
        ? await getViewerTitleReview(tx, session, titleId, seasonKey)
        : null;
      const userIds = new Set(rows.map((row) => row.userId));
      if (userId) userIds.add(userId);
      const ratings = userIds.size
        ? await tx.rating.findMany({
            where: { titleId, seasonKey, userId: { in: [...userIds] } },
            select: { userId: true, category: true },
          })
        : [];
      return {
        rows,
        profile,
        ownReview,
        total,
        pageCount,
        currentPage,
        ratings,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
  if (!result) return null;

  const ratings = new Map(
    result.ratings.map(({ userId, category }) => [userId, category]),
  );
  return {
    total: result.total,
    page: result.currentPage,
    pageCount: result.pageCount,
    sort,
    showSpoilers,
    viewer:
      result.profile && userId
        ? {
            ...(await authorDetails(result.profile)),
            rating: ratingBadge(ratings.get(userId)),
          }
        : null,
    ownReview: result.ownReview,
    items: await Promise.all(
      result.rows.map(async (row) => ({
        id: row.id,
        author: await authorDetails(row.user.profile!),
        rating: ratingBadge(ratings.get(row.userId)),
        ...reviewPresentation(row, showSpoilers),
        isOwn: row.userId === userId,
        ...toReviewHelpfulState(row),
      })),
    ),
  };
}

export type TitleReviewPage = NonNullable<
  Awaited<ReturnType<typeof getTitleReviews>>
>;

export async function revealTitleReview(
  db: Pick<PrismaClient, "review">,
  rawTitleId: string,
  rawReviewId: string,
  session: Session = null,
) {
  const titleId = canonicalIdSchema.parse(rawTitleId);
  const id = canonicalIdSchema.parse(rawReviewId);
  const review = await db.review.findUnique({
    where: {
      id,
      titleId,
      ...publicReviewWhere(viewerId(session)),
    },
    select: { text: true },
  });
  if (!review) throw new ReviewOperationError("This review is unavailable.");
  return review.text;
}

type ReviewChange =
  | ({ action: "create" | "edit" } & z.output<typeof reviewInput>)
  | { action: "delete"; titleId: string; seasonId?: string | undefined };

async function writeReview(
  db: PrismaClient,
  userId: string,
  change: ReviewChange,
) {
  const rate = await takeRateLimit({
    namespace: "title-reviews:mutation",
    signal: userId,
    limit: 20,
    windowSeconds: 60,
  });
  if (!rate.allowed)
    throw new ReviewOperationError(
      "Too many review changes. Try again shortly.",
    );

  return db.$transaction(async (tx) => {
    await lockVerifiedAccount(
      tx,
      userId,
      change.action === "delete" ? "legacy-cleanup" : "community",
    );
    if (
      change.action !== "delete" &&
      !(await tx.profile.findFirst({
        where: { ...profileWhere(), userId },
        select: { userId: true },
      }))
    )
      throw new ReviewOperationError(
        "Finish setting up your profile to write a review.",
      );

    const { titleId, seasonId } = change;
    const seasonKey = seasonId ?? "";
    await tx.$queryRaw`SELECT id FROM titles WHERE id = ${titleId} FOR SHARE`;
    const title = await tx.title.findUnique({
      where: { id: titleId, ...publicCatalogueVisibility },
      select: titleEngagementSelect,
    });
    if (!title) throw new ReviewOperationError("This title is unavailable.");
    const season = seasonId
      ? await findTitleSeason(tx, titleId, seasonId, true)
      : null;
    if (seasonId && !season)
      throw new ReviewOperationError("This season is unavailable.");
    const now = new Date();
    if (
      change.action !== "delete" &&
      !(season
        ? canEngageWithSeason(title, season, now)
        : canEngageWithTitle(title, now))
    )
      throw new ReviewOperationError(
        "Reviews open when this title is released.",
      );

    const where = { userId_titleId_seasonKey: { userId, titleId, seasonKey } };
    await tx.$queryRaw`SELECT id FROM reviews WHERE user_id = ${userId} AND title_id = ${titleId} AND season_key = ${seasonKey} FOR NO KEY UPDATE`;
    const current = await tx.review.findUnique({
      where,
      select: { ...ownSelect, moderationHiddenAt: true },
    });
    if (current?.moderationHiddenAt)
      throw new ReviewOperationError("This review is unavailable.");
    if (change.action === "delete") {
      if (current) await tx.review.delete({ where });
      return;
    }
    const { text, spoiler } = change;
    if (change.action === "create") {
      if (current)
        throw new ReviewOperationError("You’ve already reviewed this title.");
      await tx.review.create({
        data: {
          userId,
          titleId,
          seasonKey,
          seasonId: seasonId ?? null,
          text,
          spoiler,
          createdAt: now,
          updatedAt: now,
        },
      });
      await trackLibraryFromEngagement(
        tx,
        userId,
        titleId,
        title,
        now,
        "review",
        seasonId,
      );
      return;
    }
    if (!current) throw new ReviewOperationError("This review is unavailable.");
    if (current.text !== text || current.spoiler !== spoiler) {
      await tx.review.update({ where, data: { text, spoiler } });
    }
  });
}

export function createTitleReview(
  db: PrismaClient,
  session: Session,
  input: TitleReviewInput,
) {
  return writeReview(db, requireVerifiedUser(session).id, {
    ...reviewInput.parse(input),
    action: "create",
  });
}

export function editTitleReview(
  db: PrismaClient,
  session: Session,
  input: TitleReviewInput,
) {
  return writeReview(db, requireVerifiedUser(session).id, {
    ...reviewInput.parse(input),
    action: "edit",
  });
}

export function deleteTitleReview(
  db: PrismaClient,
  session: Session,
  rawTitleId: string,
  seasonId?: string,
) {
  return writeReview(db, requireVerifiedUser(session).id, {
    titleId: canonicalIdSchema.parse(rawTitleId),
    seasonId: canonicalIdSchema.optional().parse(seasonId),
    action: "delete",
  });
}
