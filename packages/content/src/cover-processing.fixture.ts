import sharp from "sharp";
import type { PrismaClient } from "@townhawll/db/runtime-client";
import type { PrivateObjectStorage } from "@townhawll/storage";
import { createCoverMediaServices } from "../../../apps/media-processor/src/cover-media.ts";

export function processCoverFixture(
  db: PrismaClient,
  storage: PrivateObjectStorage,
  upload: object,
) {
  if (!("jobId" in upload) || typeof upload.jobId !== "string")
    throw new Error("Expected a queued upload.");
  return createCoverMediaServices(db, storage).process(
    upload.jobId,
    AbortSignal.timeout(30_000),
  );
}

export function cleanCoversFixture(
  db: PrismaClient,
  storage: PrivateObjectStorage,
) {
  return createCoverMediaServices(db, storage).cleanup(
    AbortSignal.timeout(30_000),
  );
}

export function createCoverFixtureBytes() {
  return sharp({
    create: { width: 320, height: 180, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
}
