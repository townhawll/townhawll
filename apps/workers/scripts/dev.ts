import { unstable_dev } from "wrangler";
import { createLogger } from "@townhawll/observability/logger";
import {
  requireLocalDevelopmentDatabase,
  startLocalRecovery,
} from "./local-recovery.ts";
import { aiRecoveryCron, mediaDispatchCron } from "../src/schedules.ts";

const logger = createLogger("workers.dev");
async function main() {
  const { mode } = requireLocalDevelopmentDatabase(process.env);
  logger.info(
    { event: "ai.dev.starting", mode },
    `Starting Worker development runtime in ${mode} mode.`,
  );
  const worker = await unstable_dev("src/index.ts", {
    config: "wrangler.jsonc",
    local: true,
    ip: "127.0.0.1",
    port: 8787,
    experimental: {
      watch: true,
      testScheduled: true,
      showInteractiveDevSession: false,
    },
  });
  const stopRecovery = startLocalRecovery(
    async () => {
      const results = await Promise.allSettled(
        [aiRecoveryCron, mediaDispatchCron].map(async (cron) => {
          const response = await worker.fetch(
            `/cdn-cgi/local/scheduled?cron=${encodeURIComponent(cron)}`,
          );
          await response.arrayBuffer();
          if (!response.ok) throw new Error("Local recovery failed.");
        }),
      );
      if (results.some(({ status }) => status === "rejected"))
        throw new Error("Local recovery failed.");
    },
    () =>
      logger.warn(
        { event: "ai.dev.recovery.failed" },
        "Local outbox recovery failed; check the Worker logs. Recovery will retry.",
      ),
  );
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopRecovery();
    stopping ??= worker.stop();
    return stopping;
  };
  const onSignal = () => void stop();
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  logger.info(
    { event: "ai.dev.ready" },
    "Local Worker ready. Pending database operations are dispatched to its native queue every five seconds.",
  );
  try {
    await worker.waitUntilExit();
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await stop();
  }
}
void main().catch((error: unknown) => {
  const message =
    error instanceof Error && error.message
      ? error.message
      : "Local Worker could not start. Verify database settings and apps/workers/.dev.vars.";
  logger.error({ event: "ai.dev.failed" }, message);
  process.exitCode = 1;
});
