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

export const titleEngagementSelect = {
  type: true,
  primaryReleaseDate: true,
  partialReleaseDate: true,
  movie: { select: { status: true } },
  series: { select: { status: true } },
  game: { select: { releaseStatus: true } },
} satisfies Prisma.TitleSelect;

export function canEngageWithTitle(
  title: Prisma.TitleGetPayload<{ select: typeof titleEngagementSelect }>,
  now = new Date(),
) {
  const status =
    title.game?.releaseStatus ?? title.movie?.status ?? title.series?.status;
  switch (status) {
    case "UPCOMING":
    case "DELAYED":
    case "CANCELLED":
    case "EARLY_ACCESS":
    case "PLANNED":
    case "IN_PRODUCTION":
    case "POST_PRODUCTION":
      return false;
  }

  const date = readCatalogueRelease(
    title.primaryReleaseDate,
    title.partialReleaseDate,
  );
  const confirmed =
    status === "RELEASED" || status === "RETURNING" || status === "ENDED";
  if (date?.precision === "DAY")
    return (
      date.date <= now.toISOString().slice(0, 10) &&
      (status !== "CANCELED" || title.type === "SERIES")
    );
  if (status === "CANCELED") return false;
  if (!date) return confirmed;

  const endMonth =
    date.precision === "MONTH"
      ? date.month
      : date.precision === "QUARTER"
        ? date.quarter * 3
        : 12;
  return confirmed || now >= new Date(Date.UTC(date.year, endMonth, 1));
}
