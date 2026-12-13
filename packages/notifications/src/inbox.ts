import { requireUser } from "@townhawll/auth/guards";
import { canonicalIdSchema } from "@townhawll/content";
import { availableCollectionWhere } from "@townhawll/content/collections";
import {
  cardSelect,
  posterUrl,
  publicCatalogueVisibility,
  readCatalogueRelease,
} from "@townhawll/content/public-catalogue";
import { publicReviewWhere } from "@townhawll/content/title-reviews";
import { titlePath } from "@townhawll/content/title-slugs";
import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { resolveProfileAvatarUrl } from "@townhawll/profile/avatar";
import {
  getPublicProfilePath,
  publicProfileVisibility,
} from "@townhawll/profile/public-profile";
import { z } from "zod";

import { notificationCutoff } from "./retention.ts";

type Session = Parameters<typeof requireUser>[0];
const cursorSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  id: canonicalIdSchema,
});
const listSchema = z.strictObject({
  cursor: cursorSchema.optional(),
  limit: z.number().int().min(1).max(50).default(20),
});
const displayedIdsSchema = z.array(canonicalIdSchema).max(100);
export type NotificationCursor = z.infer<typeof cursorSchema>;
export type NotificationListInput = z.input<typeof listSchema>;

function recipientScope(session: Session, now: Date) {
  return {
    recipientId: requireUser(session).id,
    recipient: publicAccountWhere(now),
  };
}

function inboxWhere(
  session: Session,
  now: Date,
): Prisma.NotificationWhereInput {
  const scope = recipientScope(session, now);
  const id = scope.recipientId;
  const accountAction = { targetUserId: id };
  const contentAction = {
    affectedUserId: id,
    type: { in: ["HIDE_REVIEW", "HIDE_COLLECTION"] },
  } satisfies Prisma.ModerationActionWhereInput;

  return {
    ...scope,
    createdAt: { gte: notificationCutoff(now), lte: now },
    OR: [
      {
        actor: {
          profile: {
            ...publicProfileVisibility(id),
            username: { not: null },
            displayName: { not: null },
          },
        },
        OR: [
          { type: "NEW_FOLLOWER" },
          {
            type: "REVIEW_LIKED",
            review: { ...publicReviewWhere(id), userId: id },
          },
          {
            type: "COLLECTION_LIKED",
            collection: { ...availableCollectionWhere(id), ownerId: id },
          },
        ],
      },
      { type: "TITLE_RELEASED", title: publicCatalogueVisibility },
      {
        type: "ACCOUNT_WARNING",
        moderationAction: { ...accountAction, type: "WARN" },
      },
      {
        type: "ACCOUNT_RESTRICTED",
        moderationAction: { ...accountAction, type: "RESTRICT" },
      },
      {
        type: "ACCOUNT_BANNED",
        moderationAction: { ...accountAction, type: "BAN" },
      },
      {
        type: "ENFORCEMENT_REVOKED",
        moderationAction: {
          ...accountAction,
          type: { in: ["BAN", "RESTRICT"] },
          revokedAt: { not: null },
        },
      },
      { type: "CONTENT_HIDDEN", moderationAction: contentAction },
      {
        type: "CONTENT_RESTORED",
        moderationAction: { ...contentAction, revokedAt: { not: null } },
      },
      {
        type: "REPORT_RESOLVED",
        report: { reporterId: id, status: { in: ["RESOLVED", "DISMISSED"] } },
      },
    ],
  };
}

const titleSelect = {
  id: true,
  title: true,
  slug: true,
  type: true,
  isAnime: true,
  primaryReleaseDate: true,
  media: cardSelect.media,
} satisfies Prisma.TitleSelect;
const notificationSelect = {
  id: true,
  type: true,
  createdAt: true,
  readAt: true,
  actor: {
    select: {
      profile: {
        select: {
          username: true,
          displayName: true,
          avatarUrl: true,
          avatarObjectKey: true,
        },
      },
    },
  },
  title: { select: titleSelect },
  review: {
    select: {
      id: true,
      season: { select: { seasonNumber: true } },
      title: { select: titleSelect },
    },
  },
  collection: { select: { id: true, slug: true, name: true } },
  moderationAction: {
    select: {
      type: true,
      userFacingReason: true,
      expiresAt: true,
      revokedAt: true,
    },
  },
} satisfies Prisma.NotificationSelect;
type NotificationRow = Prisma.NotificationGetPayload<{
  select: typeof notificationSelect;
}>;

function titleSummary(
  title: Prisma.TitleGetPayload<{ select: typeof titleSelect }>,
) {
  let href = null;
  try {
    href = titlePath(title.type, title.slug);
  } catch {
    // An invalid legacy slug does not prevent the rest of the inbox from loading.
  }
  return {
    id: title.id,
    name: title.title,
    posterUrl: posterUrl(title.id, title.media[0], "CARD"),
    href,
  };
}

async function actorSummary(row: NotificationRow) {
  const profile = row.actor?.profile;
  if (!profile?.username || !profile.displayName) return null;
  return {
    username: profile.username,
    displayName: profile.displayName,
    avatarUrl: await resolveProfileAvatarUrl(profile).catch(() => null),
    href: getPublicProfilePath(profile.username),
  };
}

async function toNotification(row: NotificationRow) {
  const base = {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  };
  switch (row.type) {
    case "NEW_FOLLOWER": {
      const actor = await actorSummary(row);
      return { ...base, type: row.type, actor, href: actor?.href ?? null };
    }
    case "REVIEW_LIKED": {
      const title = row.review ? titleSummary(row.review.title) : null;
      return {
        ...base,
        type: row.type,
        actor: await actorSummary(row),
        reviewId: row.review?.id ?? null,
        title,
        href:
          title?.href && row.review?.season
            ? `${title.href}/seasons/${row.review.season.seasonNumber}`
            : (title?.href ?? null),
      };
    }
    case "COLLECTION_LIKED": {
      const collection = row.collection
        ? { id: row.collection.id, name: row.collection.name }
        : null;
      return {
        ...base,
        type: row.type,
        actor: await actorSummary(row),
        collection,
        href: row.collection
          ? `/collections/${encodeURIComponent(row.collection.slug)}`
          : null,
      };
    }
    case "TITLE_RELEASED": {
      const current = row.title;
      const release =
        current && readCatalogueRelease(current.primaryReleaseDate, null);
      const title = current
        ? {
            ...titleSummary(current),
            slug: current.slug,
            contentType:
              current.isAnime && current.type !== "GAME"
                ? ("ANIME" as const)
                : current.type,
            releaseDate: release?.precision === "DAY" ? release.date : null,
          }
        : null;
      const premiered =
        title?.contentType === "ANIME" || title?.contentType === "SERIES";
      return {
        ...base,
        type: row.type,
        title,
        href: title?.href ?? null,
        message: title
          ? `${title.name} has ${premiered ? "premiered" : "been released"}.`
          : null,
      };
    }
    case "REPORT_RESOLVED":
      return {
        ...base,
        type: row.type,
        href: null,
        message: "Your submitted report has been reviewed.",
      };
    default:
      return {
        ...base,
        type: row.type,
        href: "/settings/account-health",
        moderation: {
          actionType: row.moderationAction?.type ?? null,
          userFacingReason: row.moderationAction?.userFacingReason ?? null,
          expiresAt: row.moderationAction?.expiresAt?.toISOString() ?? null,
          revokedAt: row.moderationAction?.revokedAt?.toISOString() ?? null,
        },
      };
  }
}
export type NotificationItem = Awaited<ReturnType<typeof toNotification>>;

export async function listNotifications(
  db: Pick<PrismaClient, "$transaction">,
  session: Session,
  input: NotificationListInput = {},
  now = new Date(),
) {
  const { cursor, limit } = listSchema.parse(input);
  const scope = inboxWhere(session, now);
  const before = cursor && [
    { createdAt: { lt: new Date(cursor.createdAt) } },
    { createdAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
  ];
  const rows = await db.$transaction(
    (tx) =>
      tx.notification.findMany({
        where: before ? { AND: [scope, { OR: before }] } : scope,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        select: notificationSelect,
      }),
    { isolationLevel: "RepeatableRead" },
  );
  const page = rows.slice(0, limit);
  const last = rows.length > limit && page.at(-1);
  return {
    items: await Promise.all(page.map(toNotification)),
    nextCursor: last
      ? { createdAt: last.createdAt.toISOString(), id: last.id }
      : null,
  };
}

export function countUnreadNotifications(
  db: Pick<PrismaClient, "notification">,
  session: Session,
  now = new Date(),
) {
  return db.notification.count({
    where: { ...inboxWhere(session, now), readAt: null },
  });
}

export function markNotificationsRead(
  db: Pick<PrismaClient, "notification">,
  session: Session,
  rawIds: readonly string[],
  now = new Date(),
) {
  const ids = displayedIdsSchema.parse(rawIds);
  return db.notification.updateMany({
    where: { ...inboxWhere(session, now), id: { in: ids }, readAt: null },
    data: { readAt: now },
  });
}

export function clearNotifications(
  db: Pick<PrismaClient, "notification">,
  session: Session,
  now = new Date(),
) {
  return db.notification.deleteMany({
    where: { ...recipientScope(session, now), createdAt: { lte: now } },
  });
}
