import type { PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";

const retentionMs = 30 * 24 * 60 * 60 * 1_000;

export function notificationCutoff(now: Date) {
  return new Date(now.getTime() - retentionMs);
}

export async function removeExpiredNotifications(
  db: Pick<PrismaClient, "notification">,
  limit = 500,
  now = new Date(),
) {
  const take = z.number().int().min(1).max(5_000).parse(limit);
  const createdAt = { lt: notificationCutoff(now) };
  const rows = await db.notification.findMany({
    where: { createdAt },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take,
    select: { id: true },
  });
  return db.notification.deleteMany({
    where: { id: { in: rows.map(({ id }) => id) }, createdAt },
  });
}
