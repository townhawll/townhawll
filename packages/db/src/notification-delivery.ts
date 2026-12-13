import { createHash } from "node:crypto";
import { z } from "zod";

import type { Prisma, PrismaClient } from "../generated/prisma/client.ts";
import { publicProfileVisibility } from "./user-blocking.ts";

const canonicalIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const recipient = { recipientId: canonicalIdSchema };
const social = { ...recipient, actorId: canonicalIdSchema };
const moderationNotificationTypes = [
  "ACCOUNT_WARNING",
  "ACCOUNT_RESTRICTED",
  "ACCOUNT_BANNED",
  "ENFORCEMENT_REVOKED",
  "CONTENT_HIDDEN",
  "CONTENT_RESTORED",
] as const;

const notificationInput = z
  .discriminatedUnion("type", [
    z.strictObject({ ...social, type: z.literal("NEW_FOLLOWER") }),
    z.strictObject({
      ...social,
      type: z.literal("REVIEW_LIKED"),
      reviewId: canonicalIdSchema,
    }),
    z.strictObject({
      ...social,
      type: z.literal("COLLECTION_LIKED"),
      collectionId: canonicalIdSchema,
    }),
    z.strictObject({
      ...recipient,
      type: z.literal("TITLE_RELEASED"),
      titleId: canonicalIdSchema,
    }),
    z.strictObject({
      ...recipient,
      type: z.enum(moderationNotificationTypes),
      moderationActionId: canonicalIdSchema,
    }),
    z.strictObject({
      ...recipient,
      type: z.literal("REPORT_RESOLVED"),
      reportId: canonicalIdSchema,
    }),
  ])
  .refine(
    (input) => !("actorId" in input) || input.actorId !== input.recipientId,
    {
      message: "Social notifications require a different actor and recipient.",
    },
  );

const batchInput = z.array(notificationInput).max(500);
export type NotificationInput = z.input<typeof notificationInput>;

export const notificationPreferencesSelect = {
  notifyNewFollowers: true,
  notifyReviewLikes: true,
  notifyCollectionLikes: true,
  notifyTitleReleases: true,
  notifyReportUpdates: true,
} as const satisfies Prisma.UserSelect;

const optionalNotificationPreference: Partial<
  Record<NotificationInput["type"], keyof typeof notificationPreferencesSelect>
> = {
  NEW_FOLLOWER: "notifyNewFollowers",
  REVIEW_LIKED: "notifyReviewLikes",
  COLLECTION_LIKED: "notifyCollectionLikes",
  TITLE_RELEASED: "notifyTitleReleases",
  REPORT_RESOLVED: "notifyReportUpdates",
};

function toRow(input: NotificationInput) {
  const { recipientId, type } = input;
  const actorId = "actorId" in input ? input.actorId : null;
  const references = {
    ...("reviewId" in input && { reviewId: input.reviewId }),
    ...("collectionId" in input && { collectionId: input.collectionId }),
    ...("titleId" in input && { titleId: input.titleId }),
    ...("moderationActionId" in input && {
      moderationActionId: input.moderationActionId,
    }),
    ...("reportId" in input && { reportId: input.reportId }),
  };
  const deduplicationKey = hashNotificationKey(type, actorId, references);
  return { recipientId, type, actorId, deduplicationKey, ...references };
}

function hashNotificationKey(
  type: NotificationInput["type"],
  actorId: string | null,
  references: Record<string, string | undefined>,
) {
  return createHash("sha256")
    .update(JSON.stringify([type, actorId, references]))
    .digest("hex");
}

export function titleReleaseDeliveryKey(titleId: string) {
  return hashNotificationKey("TITLE_RELEASED", null, { titleId });
}

async function eligibleSocialRows(
  tx: Prisma.TransactionClient,
  rows: ReturnType<typeof toRow>[],
) {
  const pairs = rows.flatMap(({ actorId, recipientId }) =>
    actorId
      ? [
          { blockerId: actorId, blockedId: recipientId },
          { blockerId: recipientId, blockedId: actorId },
        ]
      : [],
  );
  if (!pairs.length) return rows;
  const members = await tx.profile.findMany({
    where: {
      ...publicProfileVisibility(),
      userId: { in: [...new Set(pairs.map(({ blockerId }) => blockerId))] },
      username: { not: null },
      displayName: { not: null },
    },
    select: { userId: true },
  });
  const eligible = new Set(members.map(({ userId }) => userId));
  const blocks = await tx.userBlock.findMany({
    where: { OR: pairs },
    select: { blockerId: true, blockedId: true },
  });
  const blocked = new Set(
    blocks.map(({ blockerId, blockedId }) => pairKey(blockerId, blockedId)),
  );
  return rows.filter(
    ({ actorId, recipientId }) =>
      !actorId ||
      (eligible.has(actorId) &&
        eligible.has(recipientId) &&
        !blocked.has(pairKey(actorId, recipientId))),
  );
}

function pairKey(first: string, second: string) {
  return JSON.stringify([first, second].sort());
}

function deliveryKey(recipientId: string, key: string) {
  return JSON.stringify([recipientId, key]);
}

async function suppressedDeliveryKeys(
  tx: Prisma.TransactionClient,
  rows: ReturnType<typeof toRow>[],
) {
  const optionalRows = rows.flatMap((row) => {
    const preference = optionalNotificationPreference[row.type];
    return preference ? [{ row, preference }] : [];
  });
  if (!optionalRows.length) return new Set<string>();
  const users = await tx.user.findMany({
    where: {
      id: { in: [...new Set(optionalRows.map(({ row }) => row.recipientId))] },
    },
    select: {
      id: true,
      ...notificationPreferencesSelect,
      titleReleaseAlertsResumedAt: true,
    },
  });
  const recipients = new Map(users.map((user) => [user.id, user]));
  const titles = new Set<string>();
  const suppressed = new Set<string>();
  for (const { row, preference } of optionalRows) {
    const user = recipients.get(row.recipientId);
    if (user?.[preference] === false) {
      suppressed.add(deliveryKey(row.recipientId, row.deduplicationKey));
    } else if (
      row.type === "TITLE_RELEASED" &&
      row.titleId &&
      user?.titleReleaseAlertsResumedAt
    ) {
      titles.add(row.titleId);
    }
  }
  if (!titles.size) return suppressed;

  // A release that occurred before opting back in also stays suppressed if Cron missed it.
  const releases = await tx.title.findMany({
    where: { id: { in: [...titles] } },
    select: { id: true, primaryReleaseDate: true },
  });
  const dates = new Map(
    releases.map(({ id, primaryReleaseDate }) => [id, primaryReleaseDate]),
  );
  for (const { row } of optionalRows) {
    if (row.type !== "TITLE_RELEASED" || !row.titleId) continue;
    const date = dates.get(row.titleId);
    const resumedAt = recipients.get(
      row.recipientId,
    )?.titleReleaseAlertsResumedAt;
    if (date && resumedAt && date < resumedAt)
      suppressed.add(deliveryKey(row.recipientId, row.deduplicationKey));
  }
  return suppressed;
}

export function createNotifications(
  db: PrismaClient | Prisma.TransactionClient,
  input: readonly NotificationInput[],
) {
  const parsed = batchInput.parse(input);
  const uniqueRows = new Map<string, ReturnType<typeof toRow>>();
  for (const notification of parsed) {
    const row = toRow(notification);
    uniqueRows.set(deliveryKey(row.recipientId, row.deduplicationKey), row);
  }

  // Acquire unique-index locks in a consistent order for overlapping batches.
  const orderedRows = [...uniqueRows.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, row]) => row);

  async function write(tx: Prisma.TransactionClient) {
    const rows = await eligibleSocialRows(tx, orderedRows);
    if (!rows.length) return { created: [], suppressed: 0 };
    const suppressed = await suppressedDeliveryKeys(tx, rows);
    // Claim suppressed events as well so retrying them after opt-in cannot backfill the inbox.
    const claimed = await tx.notificationDelivery.createManyAndReturn({
      data: rows.map(({ recipientId, deduplicationKey }) => ({
        recipientId,
        key: deduplicationKey,
      })),
      skipDuplicates: true,
      select: { recipientId: true, key: true },
    });
    const accepted = new Set(
      claimed.map(({ recipientId, key }) => deliveryKey(recipientId, key)),
    );
    const data = rows.filter(({ recipientId, deduplicationKey }) => {
      const key = deliveryKey(recipientId, deduplicationKey);
      return accepted.has(key) && !suppressed.has(key);
    });
    const suppressedCount = claimed.length - data.length;
    if (!data.length) return { created: [], suppressed: suppressedCount };
    // PostgreSQL's default now() is the enclosing transaction's start time.
    const createdAt = new Date();
    const created = await tx.notification.createManyAndReturn({
      data: data.map((row) => ({ ...row, createdAt })),
      skipDuplicates: true,
      select: { id: true },
    });
    return { created, suppressed: suppressedCount };
  }

  return "$transaction" in db ? db.$transaction(write) : write(db);
}

export async function createNotification(
  db: PrismaClient | Prisma.TransactionClient,
  input: NotificationInput,
) {
  const { created } = await createNotifications(db, [input]);
  return created[0] ?? null;
}
