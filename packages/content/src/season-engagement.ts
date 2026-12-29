import { lockVerifiedAccount } from "@townhawll/auth/account-enforcement";
import { requireVerifiedUser } from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";
import { canonicalIdSchema } from "./contracts.ts";
import {
  canEngageWithTitle,
  publicCatalogueVisibility,
  titleEngagementSelect,
} from "./public-catalogue-policy.ts";

export function visibleEngagementTitleWhere(titleId: string, seasonKey = "") {
  return {
    id: titleId,
    ...publicCatalogueVisibility,
    ...(seasonKey && {
      type: "SERIES" as const,
      seasons: { some: { id: seasonKey } },
    }),
  } satisfies Prisma.TitleWhereUniqueInput;
}

export async function findTitleSeason(
  db: Prisma.TransactionClient,
  titleId: string,
  seasonId: string,
  lock = false,
) {
  if (lock)
    await db.$queryRaw`SELECT id FROM seasons WHERE id = ${seasonId} AND series_title_id = ${titleId} FOR SHARE`;
  return db.season.findFirst({
    where: {
      id: seasonId,
      seriesTitleId: titleId,
      series: { ...publicCatalogueVisibility, type: "SERIES" },
    },
    select: { airDate: true },
  });
}

export function canEngageWithSeason(
  title: Parameters<typeof canEngageWithTitle>[0],
  season: { airDate: Date | null },
  now = new Date(),
) {
  return (
    canEngageWithTitle(title, now) &&
    hasSeasonAired(season.airDate?.toISOString().slice(0, 10), now)
  );
}

export function hasSeasonAired(
  airDate: string | null | undefined,
  now = new Date(),
) {
  return Boolean(airDate && airDate <= now.toISOString().slice(0, 10));
}

const watchInput = z.strictObject({
  titleId: canonicalIdSchema,
  seasonId: canonicalIdSchema,
  watched: z.boolean(),
});

export async function recordSeasonWatched(
  tx: Pick<Prisma.TransactionClient, "seasonWatch">,
  userId: string,
  seasonId: string,
) {
  await tx.seasonWatch.createMany({
    data: { userId, seasonId },
    skipDuplicates: true,
  });
}

export async function setSeasonWatched(
  db: PrismaClient,
  session: Parameters<typeof requireVerifiedUser>[0],
  input: z.input<typeof watchInput>,
) {
  const { id: userId } = requireVerifiedUser(session);
  const { titleId, seasonId, watched } = watchInput.parse(input);
  const rate = await takeRateLimit({
    namespace: "season-watch:mutation",
    signal: userId,
    limit: 30,
    windowSeconds: 60,
  });
  if (!rate.allowed) return false;
  return db.$transaction(async (tx) => {
    await lockVerifiedAccount(
      tx,
      userId,
      watched ? "community" : "legacy-cleanup",
    );
    await tx.$queryRaw`SELECT id FROM titles WHERE id = ${titleId} FOR SHARE`;
    const season = await findTitleSeason(tx, titleId, seasonId, true);
    if (!season) return false;
    if (watched) {
      const title = await tx.title.findUniqueOrThrow({
        where: { id: titleId },
        select: titleEngagementSelect,
      });
      if (!canEngageWithSeason(title, season)) return false;
      await recordSeasonWatched(tx, userId, seasonId);
    } else {
      await tx.seasonWatch.deleteMany({ where: { userId, seasonId } });
    }
    return true;
  });
}
