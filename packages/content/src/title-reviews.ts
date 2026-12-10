import {
  AccountUnavailableError,
  requireVerifiedUser,
} from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import type {
  Prisma,
  PrismaClient,
  RatingCategory,
} from "@townhawll/db/runtime-client";
import { resolveProfileAvatarUrl } from "@townhawll/profile/avatar";
import {
  getPublicProfilePath,
  publicProfileVisibility,
} from "@townhawll/profile/public-profile";
import { z } from "zod";

import { audiencePulseCategories } from "./audience-pulse.ts";
import { canonicalIdSchema } from "./contracts.ts";
import { publicCatalogueVisibility } from "./public-catalogue.ts";

export const reviewTextLimit = 1_000;
const pageSize = 10;
const reviewInput = z.strictObject({
  titleId: canonicalIdSchema,
  text: z.string().trim().min(1).max(reviewTextLimit),
  spoiler: z.boolean(),
});
const reviewQuery = z.strictObject({
  page: z.number().int().min(1).max(100_000).default(1),
  sort: z.enum(["newest", "oldest"]).default("newest"),
  showSpoilers: z.boolean().default(false),
});
export type TitleReviewInput = z.input<typeof reviewInput>;
export type TitleReviewQuery = z.input<typeof reviewQuery>;

export class ReviewOperationError extends Error {
  override name = "ReviewOperationError";
}

type Session = Parameters<typeof requireVerifiedUser>[0];
const profileWhere = {
  ...publicProfileVisibility,
  username: { not: null },
  displayName: { not: null },
} satisfies Prisma.ProfileWhereInput;
const profileSelect = {
  username: true,
  avatarUrl: true,
  avatarObjectKey: true,
} as const;
const ownSelect = { id: true, text: true, spoiler: true } as const;
const publicAuthor = {
  profile: { is: profileWhere },
} satisfies Prisma.UserWhereInput;

function viewerId(session: Session) {
  const user = session?.user;
  return user?.status === "ACTIVE" || user?.status === "RESTRICTED"
    ? user.id
    : undefined;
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

function ratingBadge(category: RatingCategory | undefined) {
  return (
    audiencePulseCategories.find((entry) => entry.category === category) ?? null
  );
}

export async function getViewerTitleReview(
  db: Pick<PrismaClient, "review">,
  session: Session,
  rawTitleId: string,
) {
  const titleId = canonicalIdSchema.parse(rawTitleId);
  const userId = viewerId(session);
  if (!userId) return null;
  return db.review.findUnique({
    where: {
      userId_titleId: { userId, titleId },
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
) {
  const titleId = canonicalIdSchema.parse(rawTitleId);
  const { page, sort, showSpoilers } = reviewQuery.parse(input);
  const userId = viewerId(session);
  const result = await db.$transaction(
    async (tx) => {
      if (
        !(await tx.title.findUnique({
          where: { id: titleId, ...publicCatalogueVisibility },
          select: { id: true },
        }))
      )
        return null;
      const where = {
        titleId,
        user: publicAuthor,
      } satisfies Prisma.ReviewWhereInput;
      const total = await tx.review.count({ where });
      const pageCount = Math.max(1, Math.ceil(total / pageSize));
      const currentPage = Math.min(page, pageCount);
      const direction = sort === "newest" ? "desc" : "asc";
      const rows = await tx.review.findMany({
        where,
        orderBy: [{ createdAt: direction }, { id: direction }],
        skip: (currentPage - 1) * pageSize,
        take: pageSize,
        select: {
          ...ownSelect,
          userId: true,
          createdAt: true,
          updatedAt: true,
          user: { select: { profile: { select: profileSelect } } },
        },
      });
      const profile = userId
        ? await tx.profile.findFirst({
            where: { ...profileWhere, userId },
            select: profileSelect,
          })
        : null;
      const ownReview = userId
        ? await getViewerTitleReview(tx, session, titleId)
        : null;
      const userIds = new Set(rows.map((row) => row.userId));
      if (userId) userIds.add(userId);
      const ratings = userIds.size
        ? await tx.rating.findMany({
            where: { titleId, userId: { in: [...userIds] } },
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
        text: row.spoiler && !showSpoilers ? null : row.text,
        spoilerPreview:
          row.spoiler && !showSpoilers
            ? Array.from(row.text).slice(0, 180).join("")
            : null,
        spoiler: row.spoiler,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        edited: row.updatedAt > row.createdAt,
        isOwn: row.userId === userId,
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
) {
  const titleId = canonicalIdSchema.parse(rawTitleId);
  const id = canonicalIdSchema.parse(rawReviewId);
  const review = await db.review.findUnique({
    where: {
      id,
      titleId,
      title: publicCatalogueVisibility,
      user: publicAuthor,
    },
    select: { text: true },
  });
  if (!review) throw new ReviewOperationError("This review is unavailable.");
  return review.text;
}

type ReviewChange =
  | ({ action: "create" | "edit" } & z.output<typeof reviewInput>)
  | { action: "delete"; titleId: string };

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
    const [account] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text AS status FROM users
      WHERE id = ${userId} AND email_verified IS NOT NULL FOR NO KEY UPDATE
    `;
    if (
      account?.status !== "ACTIVE" &&
      !(account?.status === "RESTRICTED" && change.action === "delete")
    ) {
      throw new AccountUnavailableError("This account is unavailable.");
    }
    if (
      change.action !== "delete" &&
      !(await tx.profile.findFirst({
        where: { ...profileWhere, userId },
        select: { userId: true },
      }))
    )
      throw new ReviewOperationError(
        "Finish setting up your profile to write a review.",
      );

    const { titleId } = change;
    await tx.$queryRaw`SELECT id FROM titles WHERE id = ${titleId} FOR SHARE`;
    if (
      !(await tx.title.findUnique({
        where: { id: titleId, ...publicCatalogueVisibility },
        select: { id: true },
      }))
    )
      throw new ReviewOperationError("This title is unavailable.");

    const where = { userId_titleId: { userId, titleId } };
    const current = await tx.review.findUnique({ where, select: ownSelect });
    if (change.action === "delete") {
      if (current) await tx.review.delete({ where });
      return;
    }
    const { text, spoiler } = change;
    if (change.action === "create") {
      if (current)
        throw new ReviewOperationError("You’ve already reviewed this title.");
      const now = new Date();
      await tx.review.create({
        data: {
          userId,
          titleId,
          text,
          spoiler,
          createdAt: now,
          updatedAt: now,
        },
      });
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
) {
  return writeReview(db, requireVerifiedUser(session).id, {
    titleId: canonicalIdSchema.parse(rawTitleId),
    action: "delete",
  });
}
