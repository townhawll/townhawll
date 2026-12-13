import { createLogger } from "@townhawll/observability/logger";
import { runNotificationMaintenance } from "../src/notification-jobs.ts";

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw new Error("The manual notification job requires a local database.");

  const { db } = await import("@townhawll/db");
  try {
    await runNotificationMaintenance(db, new Date());
  } finally {
    await db.$disconnect();
  }
}

void main().catch(() => {
  createLogger("workers.notifications").error(
    { event: "notifications.local.failed" },
    "Local notification maintenance failed. Check the local database and Worker logs.",
  );
  process.exitCode = 1;
});
