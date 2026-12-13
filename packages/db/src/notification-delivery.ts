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
    if (!rows.length) return { created: [] };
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
    const data = rows.filter(({ recipientId, deduplicationKey }) =>
      accepted.has(deliveryKey(recipientId, deduplicationKey)),
    );
    if (!data.length) return { created: [] };
    const created = await tx.notification.createManyAndReturn({
      data,
      skipDuplicates: true,
      select: { id: true },
    });
    return { created };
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
