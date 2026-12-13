import {
  publicCatalogueVisibility,
  readCatalogueRelease,
} from "@townhawll/content/public-catalogue-policy";
import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import {
  createNotifications,
  titleReleaseDeliveryKey,
} from "@townhawll/db/notification-delivery";
import { Prisma, type PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";

export { removeExpiredNotifications } from "./retention.ts";

const dayMs = 24 * 60 * 60 * 1_000;
export const releaseCatchUpDays = 7;
const optionsSchema = z.strictObject({
  now: z.date().optional(),
  titleBatchSize: z.number().int().min(1).max(100).default(40),
  recipientBatchSize: z.number().int().min(1).max(500).default(200),
});

const eligibleReleaseTitle = {
  ...publicCatalogueVisibility,
  OR: [
    {
      type: "GAME",
      game: {
        releaseStatus: { notIn: ["CANCELLED", "DELAYED", "EARLY_ACCESS"] },
      },
    },
    { type: "MOVIE", movie: { status: { not: "CANCELED" } } },
    { type: "SERIES", series: { status: { not: "CANCELED" } } },
  ],
} satisfies Prisma.TitleWhereInput;

export async function processTitleReleaseNotifications(
  db: PrismaClient,
  input: z.input<typeof optionsSchema> = {},
) {
  const {
    now = new Date(),
    titleBatchSize,
    recipientBatchSize,
  } = optionsSchema.parse(input);
  const today = new Date(now.toISOString().slice(0, 10));
  const start = new Date(today.getTime() - (releaseCatchUpDays - 1) * dayMs);
  const stats = {
    titlesProcessed: 0,
    recipientsProcessed: 0,
    notificationsCreated: 0,
    notificationsSuppressed: 0,
    duplicatesSkipped: 0,
  };
  let after: { id: string; date: Date } | undefined;

  for (;;) {
    const titles = await db.title.findMany({
      where: {
        ...eligibleReleaseTitle,
        primaryReleaseDate: { gte: start, lte: today },
        ...(after && {
          AND: [
            {
              OR: [
                { primaryReleaseDate: { gt: after.date } },
                { primaryReleaseDate: after.date, id: { gt: after.id } },
              ],
            },
          ],
        }),
      },
      orderBy: [{ primaryReleaseDate: "asc" }, { id: "asc" }],
      take: titleBatchSize,
      select: { id: true, primaryReleaseDate: true, createdAt: true },
    });
    for (const title of titles) {
      const date = title.primaryReleaseDate;
      if (!date) continue;
      after = { id: title.id, date };
      if (
        title.createdAt >= date ||
        readCatalogueRelease(date, null)?.precision !== "DAY"
      )
        continue;
      stats.titlesProcessed++;
      const deduplicationKey = titleReleaseDeliveryKey(title.id);
      let afterRecipient: string | undefined;

      for (;;) {
        const batch = await db.$transaction(
          async (tx) => {
            // Catalogue edits and Library writes use the same title row lock.
            await tx.$queryRaw`SELECT id FROM titles WHERE id = ${title.id} FOR SHARE`;
            const liveTitle = await tx.title.findFirst({
              where: {
                ...eligibleReleaseTitle,
                id: title.id,
                primaryReleaseDate: date,
                createdAt: { lt: date },
              },
              select: { type: true },
            });
            if (!liveTitle) return null;
            const where = {
              titleId: title.id,
              status:
                liveTitle.type === "GAME" ? "WANT_TO_PLAY" : "INTERESTED_IN",
              statusSince: { lt: date },
              user: {
                ...publicAccountWhere(),
                emailVerified: { not: null },
                notificationDeliveries: { none: { key: deduplicationKey } },
              },
            } satisfies Prisma.LibraryEntryWhereInput;
            const candidates = await tx.libraryEntry.findMany({
              where: {
                ...where,
                ...(afterRecipient && { userId: { gt: afterRecipient } }),
              },
              orderBy: { userId: "asc" },
              take: recipientBatchSize,
              select: { userId: true },
            });
            const last = candidates.at(-1);
            if (!last) return null;
            const ids = candidates.map(({ userId }) => userId);
            // A removal or status update that wins this lock is visible in the recheck.
            await tx.$queryRaw`
            SELECT user_id FROM library_entries
            WHERE title_id = ${title.id} AND user_id IN (${Prisma.join(ids)})
            ORDER BY user_id FOR SHARE
          `;
            const recipients = await tx.libraryEntry.findMany({
              where: { ...where, userId: { in: ids } },
              select: { userId: true },
            });
            const { created, suppressed } = await createNotifications(
              tx,
              recipients.map(({ userId }) => ({
                type: "TITLE_RELEASED",
                recipientId: userId,
                titleId: title.id,
              })),
            );
            return {
              last: last.userId,
              hasMore: candidates.length === recipientBatchSize,
              recipients: recipients.length,
              created: created.length,
              suppressed,
            };
          },
          { isolationLevel: "ReadCommitted" },
        );
        if (!batch) break;
        stats.recipientsProcessed += batch.recipients;
        stats.notificationsCreated += batch.created;
        stats.notificationsSuppressed += batch.suppressed;
        stats.duplicatesSkipped +=
          batch.recipients - batch.created - batch.suppressed;
        if (!batch.hasMore) break;
        afterRecipient = batch.last;
      }
    }
    if (titles.length < titleBatchSize || !after) return stats;
  }
}
