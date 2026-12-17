import { getLoginUrl } from "@townhawll/auth";
import { hasSeasonAired } from "@townhawll/content/season-engagement";
import { audiencePulseCategories } from "@townhawll/content/audience-pulse";
import { publicReviewWhere } from "@townhawll/content/title-reviews";
import { db } from "@townhawll/db";
import { Suspense } from "react";
import { getCurrentSession } from "@/lib/current-user";
import type { TitleDetailData } from "./title-detail-types";
import { TitleSeasonsRow } from "./title-seasons-row";

export function TitleSeasonsSection({ data }: { data: TitleDetailData }) {
  const seasons = data.seasons ?? [];
  if (seasons.length === 0) return null;
  const row = {
    slug: data.slug,
    titleId: data.id,
    fallbackPosterUrl: data.posterUrl,
    seasons,
  };

  return (
    <div className="border-t border-border-subtle pt-8">
      <Suspense fallback={<TitleSeasonsRow {...row} />}>
        <SeasonsContent
          engagementOpen={data.engagementOpen === true}
          row={row}
        />
      </Suspense>
    </div>
  );
}

async function SeasonsContent({
  engagementOpen,
  row,
}: {
  engagementOpen: boolean;
  row: Pick<
    React.ComponentProps<typeof TitleSeasonsRow>,
    "slug" | "titleId" | "fallbackPosterUrl" | "seasons"
  >;
}) {
  const { user } = (await getCurrentSession()) ?? {};
  const userId =
    user?.status === "ACTIVE" || user?.status === "RESTRICTED"
      ? user.id
      : undefined;
  const ids = row.seasons.map(({ id }) => id);
  const where = { titleId: row.titleId, seasonKey: { in: ids } };
  const summaries = await Promise.all([
    db.review.groupBy({
      by: ["seasonKey"],
      where: { ...where, ...publicReviewWhere(userId) },
      _count: { _all: true },
    }),
    db.rating.groupBy({
      by: ["seasonKey", "category"],
      where,
      _count: { _all: true },
    }),
    userId
      ? db.seasonWatch.findMany({
          where: { userId, seasonId: { in: ids } },
          select: { seasonId: true },
        })
      : Promise.resolve([]),
  ] as const).catch(() => null);
  if (!summaries) return <TitleSeasonsRow {...row} />;
  const [reviews, ratings, watched] = summaries;
  const counts = new Map(
    reviews.map((review) => [review.seasonKey, review._count._all]),
  );
  const watchedIds = new Set(watched.map(({ seasonId }) => seasonId));
  const tallies = new Map<string, Map<string, number>>();
  for (const { seasonKey, category, _count } of ratings) {
    const counts = tallies.get(seasonKey) ?? new Map<string, number>();
    counts.set(category, _count._all);
    tallies.set(seasonKey, counts);
  }

  return (
    <TitleSeasonsRow
      {...row}
      engagement={Object.fromEntries(
        row.seasons.map(({ id, airDate }) => {
          const watched = watchedIds.has(id);
          const canMarkWatched = engagementOpen && hasSeasonAired(airDate);
          return [
            id,
            {
              watched,
              canChangeWatch: Boolean(
                user?.emailVerified &&
                (watched ? userId : canMarkWatched && user.status === "ACTIVE"),
              ),
              watchLoginHref:
                !user && canMarkWatched
                  ? getLoginUrl(
                      `/series/${encodeURIComponent(row.slug)}#title-seasons-heading`,
                    )
                  : undefined,
              reviews: counts.get(id) ?? 0,
              votes: audiencePulseCategories.map(({ category, colour }) => ({
                category,
                colour,
                count: tallies.get(id)?.get(category) ?? 0,
              })),
            },
          ];
        }),
      )}
    />
  );
}
