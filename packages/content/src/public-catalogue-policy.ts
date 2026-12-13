import type { Prisma } from "@townhawll/db/runtime-client";
import { releaseDateSchema } from "@townhawll/integrations/contracts";

export const publicCatalogueVisibility = {
  publicationStatus: "PUBLISHED",
  reviewStatus: "APPROVED",
  deletedAt: null,
} as const satisfies Prisma.TitleWhereInput;

export function readCatalogueRelease(
  date: Date | null,
  partial: Prisma.JsonValue,
) {
  const result = releaseDateSchema.safeParse(
    date
      ? { precision: "DAY", date: date.toISOString().slice(0, 10) }
      : partial,
  );
  return result.success ? result.data : null;
}
