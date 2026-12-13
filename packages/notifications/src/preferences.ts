import { AccountUnavailableError, requireUser } from "@townhawll/auth/guards";
import { publicAccountWhere } from "@townhawll/db/account-enforcement";
import { notificationPreferencesSelect } from "@townhawll/db/notification-delivery";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";

type Session = Parameters<typeof requireUser>[0];
export type NotificationPreferences = Prisma.UserGetPayload<{
  select: typeof notificationPreferencesSelect;
}>;

const optionalBoolean = z.boolean().exactOptional();
const updateSchema = z.strictObject({
  notifyNewFollowers: optionalBoolean,
  notifyReviewLikes: optionalBoolean,
  notifyCollectionLikes: optionalBoolean,
  notifyTitleReleases: optionalBoolean,
  notifyReportUpdates: optionalBoolean,
} satisfies Record<keyof NotificationPreferences, typeof optionalBoolean>);
export type NotificationPreferencesUpdate = z.input<typeof updateSchema>;

async function readPreferences(
  db: Pick<PrismaClient, "user">,
  id: string,
  now: Date,
) {
  const preferences = await db.user.findUnique({
    where: { id, ...publicAccountWhere(now) },
    select: notificationPreferencesSelect,
  });
  if (!preferences)
    throw new AccountUnavailableError("This account is unavailable.");
  return preferences;
}

export function getNotificationPreferences(
  db: Pick<PrismaClient, "user">,
  session: Session,
) {
  return readPreferences(db, requireUser(session).id, new Date());
}

export function updateNotificationPreferences(
  db: Pick<PrismaClient, "$transaction">,
  session: Session,
  input: NotificationPreferencesUpdate,
  now = new Date(),
) {
  const { id } = requireUser(session);
  const updates = updateSchema.parse(input);
  return db.$transaction(async (tx) => {
    // Serialize preference changes and account enforcement on this user.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR NO KEY UPDATE`;
    const current = await readPreferences(tx, id, now);
    if (Object.keys(updates).length === 0) return current;
    const resumed =
      updates.notifyTitleReleases === true && !current.notifyTitleReleases;
    return tx.user.update({
      where: { id },
      data: {
        ...updates,
        ...(resumed && { titleReleaseAlertsResumedAt: now }),
      },
      select: notificationPreferencesSelect,
    });
  });
}
