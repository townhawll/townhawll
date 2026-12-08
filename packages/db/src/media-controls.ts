import { mediaSwitchEnabled } from "@townhawll/config/queue-env";
import type { PrismaClient } from "../generated/prisma/client.ts";

export const catalogueMediaSwitches = {
  INGESTION: "MEDIA_INGESTION_ENABLED",
  PROCESSING: "MEDIA_PROCESSING_ENABLED",
  MAINTENANCE: "MEDIA_MAINTENANCE_ENABLED",
} as const;
export type CatalogueMediaSwitch = keyof typeof catalogueMediaSwitches;

export async function catalogueMediaEnabled(
  db: Pick<PrismaClient, "catalogueMediaControl">,
  key: CatalogueMediaSwitch,
  env: { [key: string]: string | undefined } = process.env,
) {
  if (!mediaSwitchEnabled(env[catalogueMediaSwitches[key]])) return false;
  const control = await db.catalogueMediaControl.findUnique({
    where: { key },
    select: { paused: true },
  });
  return !control?.paused;
}
