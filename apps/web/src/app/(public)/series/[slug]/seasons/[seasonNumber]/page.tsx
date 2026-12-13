import { getLoginUrl } from "@townhawll/auth";
import { hasSeasonAired } from "@townhawll/content/season-engagement";
import { db } from "@townhawll/db";
import { ArrowLeft, CalendarDays, Layers } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { TitleArtwork } from "@/components/catalogue";
import { ArtworkZoom } from "@/components/catalogue/artwork-zoom";
import { SeasonWatchButton } from "@/components/title-detail/season-watch-button";
import { TitleAudiencePulse } from "@/components/title-detail/title-audience-pulse";
import {
  TitleReviews,
  type TitleReviewSearchParams,
} from "@/components/title-detail/title-reviews";
import { getCurrentSession } from "@/lib/current-user";
import { resolveCanonicalTitleData } from "@/lib/public-title-route";

export const dynamic = "force-dynamic";

export default async function SeasonPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; seasonNumber: string }>;
  searchParams: Promise<TitleReviewSearchParams>;
}) {
  const { slug, seasonNumber } = await params;
  if (!/^(0|[1-9][0-9]{0,9})$/.test(seasonNumber)) notFound();
  const [series, session, query] = await Promise.all([
    resolveCanonicalTitleData(slug, "SERIES"),
    getCurrentSession(),
    searchParams,
  ]);
  const season = series.seasons?.find(
    (item) => item.seasonNumber === Number(seasonNumber),
  );
  if (!season) notFound();

  const seriesHref = `/series/${encodeURIComponent(series.slug)}`;
  const href = `${seriesHref}/seasons/${season.seasonNumber}`;
  const numberLabel =
    season.seasonNumber === 0 ? "Specials" : `Season ${season.seasonNumber}`;
  const name = season.name?.trim() || numberLabel;
  const year = season.airDate?.slice(0, 4);
  const engagementOpen = Boolean(
    series.engagementOpen && hasSeasonAired(season.airDate),
  );
  const data = {
    ...series,
    title: name,
    engagementOpen,
    seasonId: season.id,
    engagementHref: href,
  };
  const user = session?.user;
  const eligible = user?.status === "ACTIVE" || user?.status === "RESTRICTED";
  const watched =
    eligible &&
    Boolean(
      await db.seasonWatch.findUnique({
        where: { userId_seasonId: { userId: user.id, seasonId: season.id } },
        select: { seasonId: true },
      }),
    );

  return (
    <div className="space-y-6">
      <Link
        href={seriesHref}
        className="inline-flex items-center gap-2 text-sm text-foreground-secondary hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to {series.title}
      </Link>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_15rem]">
        <aside className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-3 self-start rounded-xl border border-border-subtle bg-surface-1 p-3 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4 lg:col-start-2 lg:row-start-1 lg:grid-cols-1">
          <div className="min-w-0">
            <ArtworkZoom
              label={`${name} poster`}
              src={season.masterPosterUrl ?? season.posterUrl}
            >
              <TitleArtwork
                alt={`${name} poster`}
                kind="SERIES"
                src={season.posterUrl ?? season.masterPosterUrl}
                aspectRatio="portrait"
                sizes="(min-width: 1024px) 216px, (min-width: 640px) 128px, 88px"
              />
            </ArtworkZoom>
          </div>
          <div className="min-w-0 space-y-3.5">
            <div className="space-y-1">
              <p className="text-sm text-foreground-secondary">
                {series.title}
              </p>
              <h1 className="text-xl leading-tight font-semibold tracking-tight lg:text-2xl">
                {name}
              </h1>
              {name !== numberLabel && (
                <p className="text-xs text-foreground-muted">{numberLabel}</p>
              )}
            </div>
            {(year || season.episodeCount != null) && (
              <dl className="space-y-2 border-t border-border-subtle pt-3 text-sm">
                {year && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="flex items-center gap-2 text-foreground-secondary">
                      <CalendarDays aria-hidden="true" className="size-3.5" />
                      Year
                    </dt>
                    <dd className="font-medium tabular-nums">{year}</dd>
                  </div>
                )}
                {season.episodeCount != null && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="flex items-center gap-2 text-foreground-secondary">
                      <Layers aria-hidden="true" className="size-3.5" />
                      Episodes
                    </dt>
                    <dd className="font-medium tabular-nums">
                      {season.episodeCount}
                    </dd>
                  </div>
                )}
              </dl>
            )}
            <SeasonWatchButton
              titleId={series.id}
              seasonId={season.id}
              watched={watched}
              canChange={Boolean(
                user?.emailVerified &&
                (watched
                  ? eligible
                  : engagementOpen && user.status === "ACTIVE"),
              )}
              loginHref={
                engagementOpen && !user ? getLoginUrl(href) : undefined
              }
            />
          </div>
        </aside>
        <div className="min-w-0 space-y-8 lg:col-start-1 lg:row-start-1">
          <TitleAudiencePulse data={data} />
          <TitleReviews data={data} query={query} />
        </div>
      </div>
    </div>
  );
}
