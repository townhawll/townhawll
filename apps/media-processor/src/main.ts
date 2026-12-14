import { loadMediaProcessorEnvironment } from "@townhawll/config/server-env";
import { catalogueMediaEnabled } from "@townhawll/db/media-controls";
import { createLogger } from "@townhawll/observability/logger";
import { createCatalogueR2Storage } from "@townhawll/storage/catalogue-r2";

import { createCoverMediaServices } from "./cover-media.js";
import { createMediaExecutionServices } from "./execute-catalogue-media.js";
import { createMediaHttpServer } from "./http-server.js";

const logger = createLogger("media-processor", process.stderr);

async function start() {
  const environment = loadMediaProcessorEnvironment();
  // Validate storage settings without making a network request.
  const storage = createCatalogueR2Storage();
  const { db } = await import("@townhawll/db");
  const { server, close } = createMediaHttpServer({
    secret: environment.MEDIA_PROCESSOR_INVOCATION_SECRET,
    services: createMediaExecutionServices(db, storage),
    covers: createCoverMediaServices(db),
    mediaEnabled: (key) => catalogueMediaEnabled(db, key),
  });

  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    // Bound shutdown even if a native transform or database disconnect stalls.
    const deadline = setTimeout(() => process.exit(1), 30_000);
    deadline.unref();
    try {
      const drained = await close();
      storage.close();
      await db.$disconnect();
      logger.info(
        { event: "media_processor.stopped", drained },
        "Media processor stopped",
      );
      if (!drained) process.exit(1);
    } catch {
      logger.error(
        { event: "media_processor.shutdown_failed" },
        "Media processor shutdown failed",
      );
      process.exit(1);
    } finally {
      clearTimeout(deadline);
    }
  }

  server.on("error", () => {
    logger.error(
      { event: "media_processor.listen_failed" },
      "Media processor HTTP server failed",
    );
    process.exitCode = 1;
    void stop();
  });
  process.once("SIGTERM", () => void stop());
  process.once("SIGINT", () => void stop());
  server.listen(environment.PORT, environment.MEDIA_PROCESSOR_HOST, () => {
    logger.info(
      { event: "media_processor.listening", port: environment.PORT },
      "Media processor listening",
    );
  });
}

try {
  await start();
} catch {
  logger.error(
    { event: "media_processor.startup_failed" },
    "Media processor startup failed. Check invocation secret, listening settings, database and R2 configuration.",
  );
  process.exitCode = 1;
}
