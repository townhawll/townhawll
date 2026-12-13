import type { PrismaClient } from "@townhawll/db/runtime-client";
import {
  processTitleReleaseNotifications,
  removeExpiredNotifications,
} from "@townhawll/notifications/jobs";
import { createLogger } from "@townhawll/observability/logger";
import { serializeSafeError } from "@townhawll/observability/redact";

async function cleanup(db: PrismaClient, now: Date) {
  let expiredRemoved = 0;
  for (let batch = 0; batch < 4; batch++) {
    const { count } = await removeExpiredNotifications(db, 500, now);
    expiredRemoved += count;
    if (count < 500) break;
  }
  return { expiredRemoved };
}

export async function runNotificationMaintenance(db: PrismaClient, now: Date) {
  const logger = createLogger("workers.notifications");
  const started = performance.now();
  logger.info(
    {
      event: "notifications.scheduled.started",
      scheduledAt: now.toISOString(),
    },
    "Notification maintenance started.",
  );
  const [release, retention] = await Promise.allSettled([
    processTitleReleaseNotifications(db, { now }),
    cleanup(db, now),
  ]);
  const durationMs = Math.round(performance.now() - started);
  if (release.status === "rejected" || retention.status === "rejected") {
    logger.error(
      {
        event: "notifications.scheduled.failed",
        durationMs,
        ...(release.status === "fulfilled"
          ? release.value
          : { releaseError: serializeSafeError(release.reason).type }),
        ...(retention.status === "fulfilled"
          ? retention.value
          : { cleanupError: serializeSafeError(retention.reason).type }),
      },
      "Notification maintenance failed. A subsequent run can retry.",
    );
    throw new Error("Notification maintenance failed.");
  }
  const summary = { ...release.value, ...retention.value, durationMs };
  logger.info(
    { event: "notifications.scheduled.completed", ...summary },
    "Notification maintenance completed.",
  );
  return summary;
}
