import { getLoginUrl } from "@townhawll/auth";
import { TownHawllLogo } from "@/components/brand/townhawll-logo";
import { getCollectionCard } from "@townhawll/content/collection-discovery";
import { listCollectionItems } from "@townhawll/content/collection-items";
import {
  collectionLookupSchema,
  collectionViewerId,
} from "@townhawll/content/collections";
import type { PublicCatalogueCard } from "@townhawll/content/public-catalogue";
import { db } from "@townhawll/db";
import {
  getPublicProfileByUsername,
  getPublicProfilePath,
} from "@townhawll/profile/public-profile";
import { Avatar, Badge } from "@townhawll/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { CollectionActivityButtons } from "@/components/collections/collection-activity-buttons";
import { DeleteCollection } from "@/components/collections/collection-card-actions";
import { CollectionCoverProgress } from "@/components/collections/collection-cover-progress";
import { CollectionCover } from "@/components/collections/collection-cover";
import { CollectionDetail } from "@/components/collections/collection-detail";
import { OpenCollectionEditor } from "@/components/collections/collection-editor";
import { ReportMenu } from "@/components/reporting/report-dialog";
import { collectionHref, visibilityLabel } from "@/lib/collection-ui";
import { getCurrentSession } from "@/lib/current-user";
import { toCatalogueTitleItem } from "@/lib/public-catalogue-adapters";

type Route = { params: Promise<{ slug: string }> };
const date = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});

const readPage = cache(async (slug: string) => {
  const lookup = collectionLookupSchema.safeParse({ slug });
  if (!lookup.success) return null;
  const session = await getCurrentSession();
  const detail = await getCollectionCard(db, lookup.data, session);
  return detail ? { ...detail, session } : null;
});

export async function generateMetadata({ params }: Route): Promise<Metadata> {
  const { slug } = await params;
  const result = await readPage(slug);
  if (result?.card.visibility !== "PUBLIC")
    return {
      title: "Collection — TownHawll",
      robots: { index: false, follow: false },
    };
  return {
    title: `${result.card.name} — TownHawll`,
    ...(result.card.description && {
      description: result.card.description.slice(0, 160),
    }),
    alternates: { canonical: collectionHref(result.card.slug) },
  };
}

function releaseKey(
  release: PublicCatalogueCard["releaseDate"],
): number | null {
  if (!release) return null;
  if (release.precision === "DAY")
    return Number(release.date.replaceAll("-", ""));
  const month =
    release.precision === "MONTH"
      ? release.month
      : release.precision === "QUARTER"
        ? (release.quarter - 1) * 3 + 1
        : 1;
  return release.year * 10000 + month * 100 + 1;
}

export default async function CollectionPage({ params }: Route) {
  const { slug } = await params;
  const result = await readPage(slug);
  if (!result) notFound();
  const { card, ownerId, session } = result;
  const owner = ownerId !== null && collectionViewerId(session) === ownerId;
  const mayEdit = owner && Boolean(session?.user.emailVerified);
  const [list, creator] = await Promise.all([
    listCollectionItems(db, { id: card.id }, session, { pageSize: 200 }),
    card.creator ? getPublicProfileByUsername(card.creator.username) : null,
  ]);
  if (!list) notFound();
  const completed = new Set(list.completedTitleIds);
  const items = list.items.map((title) => ({
    item: toCatalogueTitleItem(title),
    isAnime: title.isAnime,
    releaseKey: releaseKey(title.releaseDate),
    addedAt: list.addedAtByTitleId[title.id] ?? "",
    completed: completed.has(title.id),
  }));
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <Link
        href="/collections/discover"
        className="inline-block text-xs text-foreground-secondary hover:underline"
      >
        Collections
      </Link>
      <CollectionDetail
        id={card.id}
        items={items}
        mayEdit={mayEdit}
        signedIn={Boolean(session)}
      >
        <header className="space-y-4">
          <CollectionCover
            src={card.coverUrl}
            className="aspect-[2/1] max-h-90 sm:aspect-[21/9]"
            eager
          />
          {mayEdit && <CollectionCoverProgress id={card.id} />}
          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h1 className="min-w-0 wrap-anywhere text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">
                {card.name}
              </h1>
              {(owner || card.visibility === "UNLISTED") && (
                <Badge variant="neutral">
                  {visibilityLabel(card.visibility)}
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-foreground-secondary">
              {card.source === "EDITORIAL" && (
                <span className="inline-flex items-center gap-2">
                  <TownHawllLogo variant="mark" decorative className="h-5" />
                  <span>TownHawll</span>
                  <span className="rounded-full border border-border-subtle px-2 py-0.5 text-xs">
                    Official
                  </span>
                </span>
              )}
              {card.creator && (
                <Link
                  className="inline-flex min-w-0 items-center gap-2 font-medium text-foreground hover:underline"
                  href={getPublicProfilePath(card.creator.username)}
                >
                  <Avatar
                    alt=""
                    src={creator?.avatarUrl ?? null}
                    fallback={card.creator.displayName}
                    className="size-7 shrink-0 rounded-full text-2xl"
                  />
                  <span className="truncate">@{card.creator.username}</span>
                </Link>
              )}
              <span>
                {list.total} {list.total === 1 ? "title" : "titles"}
              </span>
              <span>
                Updated{" "}
                <time dateTime={card.updatedAt}>
                  {date.format(new Date(card.updatedAt))}
                </time>
              </span>
            </div>
            {card.description && (
              <p className="max-w-2xl whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-foreground-secondary sm:text-base">
                {card.description}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <CollectionActivityButtons
              key={`${card.id}:${card.liked}:${card.bookmarked}`}
              id={card.id}
              slug={card.slug}
              name={card.name}
              visibility={card.visibility}
              liked={card.liked}
              bookmarked={card.bookmarked}
              likeCount={card.likeCount}
              signedIn={Boolean(session)}
              owner={owner}
            />
            {!owner && card.source === "COMMUNITY" && (
              <ReportMenu
                target={{ targetType: "COLLECTION", targetId: card.id }}
                signInHref={
                  session?.user
                    ? undefined
                    : getLoginUrl(collectionHref(card.slug))
                }
              />
            )}
            {mayEdit && (
              <div className="flex flex-wrap gap-2">
                <OpenCollectionEditor collection={card} />
                <DeleteCollection id={card.id} name={card.name} leave />
              </div>
            )}
          </div>
        </header>
      </CollectionDetail>
    </div>
  );
}
