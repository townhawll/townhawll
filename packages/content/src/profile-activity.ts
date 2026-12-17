import type { requireUser } from "@townhawll/auth/guards";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import {
  profileFollowSelect,
  toProfileFollowSummary,
} from "@townhawll/profile/following";
import { publicProfileVisibility } from "@townhawll/profile/public-profile";
import { z } from "zod";

import { audiencePulseCategories, ratingBadge } from "./audience-pulse.ts";
import { canonicalIdSchema } from "./contracts.ts";
import {
  cardSelect,
  publicCatalogueVisibility,
  toCard,
} from "./public-catalogue.ts";
import {
  reviewHelpfulSelect,
  reviewPresentation,
  toReviewHelpfulState,
} from "./title-reviews.ts";
import {
  libraryCardTitleSelect,
  libraryStatusSchema,
  toLibraryCardTitle,
} from "./user-library.ts";

const pageSize = 12;
const previewSize = 4;
export const profileActivityTabs = [
  "overview",
  "library",
  "ratings",
  "reviews",
] as const;
const KIND = z.enum(["GAME", "MOVIE", "SERIES"]);
const querySchema = z.strictObject({
  tab: z.enum(profileActivityTabs).default("overview"),
  kind: KIND.optional(),
  status: libraryStatusSchema.optional(),
  ownedOnly: z.boolean().default(false),
  category: z
    .enum(audiencePulseCategories.map(({ category }) => category))
    .optional(),
  page: z.number().int().min(1).max(100_000).default(1),
});
export { querySchema as profileActivityQuerySchema };
export type ProfileActivityQuery = z.input<typeof querySchema>;

type Tx = Prisma.TransactionClient;
const librarySelect = {
  title: { select: cardSelect },
  owned: true,
  status: true,
  updatedAt: true,
} as const;
const ratingSelect = {
  title: { select: cardSelect },
  category: true,
  updatedAt: true,
} as const;
type Session = Parameters<typeof requireUser>[0];
const reviewSelect = (session: Session) =>
  ({
    ...reviewHelpfulSelect(session),
    title: { select: cardSelect },
    id: true,
    text: true,
    spoiler: true,
    createdAt: true,
    updatedAt: true,
  }) as const;
const recentTitleOrder = [{ updatedAt: "desc" }, { titleId: "asc" }] as const;
const recentReviewOrder = [{ updatedAt: "desc" }, { id: "asc" }] as const;

function libraryItem(
  row: Prisma.LibraryEntryGetPayload<{ select: typeof librarySelect }>,
) {
  return {
    ...row,
    title: toCard(row.title),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function ratingItem(
  row: Prisma.RatingGetPayload<{ select: typeof ratingSelect }>,
) {
  return {
    title: toCard(row.title),
    rating: ratingBadge(row.category),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function reviewItems(
  tx: Tx,
  userId: string,
  rows: Prisma.ReviewGetPayload<{ select: ReturnType<typeof reviewSelect> }>[],
) {
  const ratings = rows.length
    ? await tx.rating.findMany({
        where: {
          userId,
          seasonKey: "",
          titleId: { in: rows.map(({ title }) => title.id) },
        },
        select: { titleId: true, category: true },
      })
    : [];
  const categories = new Map(
    ratings.map(({ titleId, category }) => [titleId, category]),
  );
  return rows.map((row) => ({
    id: row.id,
    title: toCard(row.title),
    rating: ratingBadge(categories.get(row.title.id)),
    ...reviewPresentation(row, false),
    ...toReviewHelpfulState(row),
  }));
}

function paginate(total: number, requestedPage: number) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageCount, requestedPage);
  return { total, pageCount, page, skip: (page - 1) * pageSize };
}

async function readActivity(
  tx: Tx,
  userId: string,
  query: z.output<typeof querySchema>,
  session: Session,
) {
  const visible = { userId, title: publicCatalogueVisibility };
  const tracked = { ...visible, status: { not: null } };
  const filteredTitle = {
    ...publicCatalogueVisibility,
    ...(query.kind && { type: query.kind }),
  };
  const trackedCount = await tx.libraryEntry.count({ where: tracked });
  const rated = await tx.rating.count({ where: { ...visible, seasonKey: "" } });
  const visibleReviews = {
    ...visible,
    seasonKey: "",
    moderationHiddenAt: null,
  };
  const written = await tx.review.count({ where: visibleReviews });
  const stats = { tracked: trackedCount, rated, reviews: written };

  switch (query.tab) {
    case "library": {
      const where = {
        userId,
        title: query.ownedOnly
          ? { ...filteredTitle, AND: [{ type: "GAME" }] }
          : filteredTitle,
        ...(query.status && { status: query.status }),
        ...(query.ownedOnly && { owned: true }),
      } satisfies Prisma.LibraryEntryWhereInput;
      const paging = paginate(
        await tx.libraryEntry.count({ where }),
        query.page,
      );
      const rows = await tx.libraryEntry.findMany({
        where,
        orderBy: [...recentTitleOrder],
        select: {
          ...librarySelect,
          title: { select: libraryCardTitleSelect(userId) },
        },
        skip: paging.skip,
        take: pageSize,
      });
      return {
        tab: query.tab,
        stats,
        paging,
        items: rows.map(({ title, updatedAt, ...entry }) => ({
          ...entry,
          ...toLibraryCardTitle(title),
          updatedAt: updatedAt.toISOString(),
        })),
      } as const;
    }
    case "ratings": {
      const where = {
        userId,
        title: filteredTitle,
        seasonKey: "",
        ...(query.category && { category: query.category }),
      } satisfies Prisma.RatingWhereInput;
      const total =
        query.kind || query.category ? await tx.rating.count({ where }) : rated;
      const paging = paginate(total, query.page);
      const rows = await tx.rating.findMany({
        where,
        orderBy: [...recentTitleOrder],
        select: ratingSelect,
        skip: paging.skip,
        take: pageSize,
      });
      return {
        tab: query.tab,
        stats,
        paging,
        items: rows.map(ratingItem),
      } as const;
    }
    case "reviews": {
      const paging = paginate(written, query.page);
      const rows = await tx.review.findMany({
        where: visibleReviews,
        orderBy: [...recentReviewOrder],
        select: reviewSelect(session),
        skip: paging.skip,
        take: pageSize,
      });
      return {
        tab: query.tab,
        stats,
        paging,
        items: await reviewItems(tx, userId, rows),
      } as const;
    }
    case "overview": {
      const playingRows = await tx.libraryEntry.findMany({
        where: {
          ...visible,
          status: "PLAYING",
          title: { ...publicCatalogueVisibility, type: "GAME" },
        },
        select: librarySelect,
        orderBy: [...recentTitleOrder],
        take: previewSize,
      });
      const trackedRows = await tx.libraryEntry.findMany({
        where: tracked,
        select: librarySelect,
        orderBy: [...recentTitleOrder],
        take: previewSize,
      });
      const ratingRows = await tx.rating.findMany({
        where: { ...visible, seasonKey: "" },
        select: ratingSelect,
        orderBy: [...recentTitleOrder],
        take: previewSize,
      });
      const reviewRows = await tx.review.findMany({
        where: visibleReviews,
        select: reviewSelect(session),
        orderBy: [...recentReviewOrder],
        take: previewSize,
      });
      const recentlyTracked = trackedRows.map(libraryItem);
      const ratings = ratingRows.map(ratingItem);
      const reviews = await reviewItems(tx, userId, reviewRows);
      const recentActivity = [
        ...recentlyTracked.map(({ title, updatedAt }) => ({
          title,
          updatedAt,
          label: "Tracking updated",
          source: "library",
        })),
        ...ratings.map(({ title, updatedAt }) => ({
          title,
          updatedAt,
          label: "Rating updated",
          source: "ratings",
        })),
        ...reviews.map(({ title, updatedAt, edited }) => ({
          title,
          updatedAt,
          label: edited ? "Review edited" : "Review posted",
          source: "reviews",
        })),
      ]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 6);
      return {
        tab: query.tab,
        stats,
        playing: playingRows.map(libraryItem),
        recentlyTracked,
        ratings,
        reviews,
        recentActivity,
      } as const;
    }
  }
}

export async function getProfileActivity(
  db: PrismaClient,
  rawUserId: string,
  session: Parameters<typeof requireUser>[0] = null,
  input: ProfileActivityQuery = {},
) {
  const userId = canonicalIdSchema.parse(rawUserId);
  const query = querySchema.parse(input);
  const viewer = session?.user;
  const owner =
    viewer?.id === userId &&
    (viewer.status === "ACTIVE" || viewer.status === "RESTRICTED");
  return db.$transaction(
    async (tx) => {
      const profile = await tx.profile.findFirst({
        where: {
          ...publicProfileVisibility(viewer?.id),
          userId,
          username: { not: null },
          displayName: { not: null },
        },
        select: {
          activityPublic: true,
          user: { select: profileFollowSelect(userId, viewer?.id) },
        },
      });
      if (!profile) return null;
      const follow = toProfileFollowSummary(
        profile.user,
        profile.activityPublic || owner,
      );
      if (!profile.activityPublic && !owner)
        return { access: "private", follow } as const;
      return {
        access: "visible",
        owner,
        activityPublic: profile.activityPublic,
        follow,
        data: await readActivity(tx, userId, query, session),
      } as const;
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export type ProfileActivity = Awaited<ReturnType<typeof getProfileActivity>>;
