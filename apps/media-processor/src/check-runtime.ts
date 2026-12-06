import { createLogger } from "@townhawll/observability/logger";

const logger = createLogger("media-processor");

try {
  const { default: sharp } = await import("sharp");
  const png = await sharp({
    create: { width: 4, height: 2, channels: 4, background: "#00000000" },
  })
    .png()
    .toBuffer();
  const webp = await sharp(png).webp().toBuffer();
  const { format, width, height, hasAlpha } = await sharp(webp).metadata();

  if (format !== "webp" || width !== 4 || height !== 2 || !hasAlpha) {
    throw new Error("Unexpected Sharp smoke test output");
  }

  logger.info(
    {
      event: "media.runtime.ready",
      platform: process.platform,
      architecture: process.arch,
      sharpVersion: sharp.versions.sharp,
      libvipsVersion: sharp.versions.vips,
    },
    "Sharp runtime check passed",
  );
} catch (error) {
  logger.error(
    { event: "media.runtime.failed", err: error },
    "Sharp runtime check failed",
  );
  process.exitCode = 1;
}
