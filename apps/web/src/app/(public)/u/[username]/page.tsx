import { getLoginUrl } from "@townhawll/auth";
import {
  listCreatedCollectionCards,
  listPublicProfileCollections,
} from "@townhawll/content/collection-discovery";
import {
  getProfileActivity,
  profileActivityQuerySchema,
  type ProfileActivityQuery,
} from "@townhawll/content/profile-activity";
import { db } from "@townhawll/db";
import { getProfileAvatarUrl } from "@townhawll/profile/avatar";
import {
  getPublicProfilePath,
  getPublicProfileByUsername,
  isCanonicalProfileUsername,
  type PublicProfile,
} from "@townhawll/profile/public-profile";
import { Avatar, buttonVariants } from "@townhawll/ui";
import { LockKeyhole } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { Suspense, cache } from "react";

import { getCurrentSession } from "@/lib/current-user";
import { CollectionGrid } from "@/components/collections/collection-grid";
import { CollectionPagination } from "@/components/collections/collection-list-layout";
import { ReportMenu } from "@/components/reporting/report-dialog";
import { UserBlockDialog } from "@/components/profile/user-block-dialog";
import { ProfileActivityView } from "@/components/profile/profile-activity-view";
import { ProfileStats } from "@/components/profile/profile-stats";
import { ProfileTabPendingProvider } from "@/components/profile/profile-tab-pending";
import {
  FollowButton,
  FollowListDialog,
} from "@/components/profile/profile-follows";

const getProfile = cache(async (username: string) => {
  const session = await getCurrentSession();
  return getPublicProfileByUsername(username, undefined, session?.user?.id);
});

interface PublicProfilePageProps {
  params: Promise<{ username: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({
  params,
}: PublicProfilePageProps): Promise<Metadata> {
  const { username } = await params;
  const profile = await getProfile(username);

  if (!profile) {
    return {
      title: "Profile not found — TownHawll",
      robots: { index: false, follow: false },
    };
  }

  const description = profile.bio?.trim()
    ? profile.bio.trim().slice(0, 160)
    : `View ${profile.displayName}'s profile on TownHawll.`;

  return {
    title: `${profile.displayName} (@${profile.username}) — TownHawll`,
    description,
    alternates: { canonical: `/u/${profile.username}` },
  };
}

export default async function PublicProfilePage({
  params,
  searchParams,
}: PublicProfilePageProps) {
  const { username: requestedUsername } = await params;
  const profile = await getProfile(requestedUsername);
  if (!profile) notFound();

  const search = await searchParams;
  if (!isCanonicalProfileUsername(requestedUsername, profile.username)) {
    const canonicalSearch = new URLSearchParams();
    for (const [key, value] of Object.entries(search)) {
      if (typeof value === "string") canonicalSearch.set(key, value);
    }
    const query = canonicalSearch.toString();
    permanentRedirect(
      `${getPublicProfilePath(profile.username)}${query ? `?${query}` : ""}`,
    );
  }

  return (
    <Suspense
      fallback={
        <p
          className="mx-auto w-full max-w-5xl py-6 text-sm text-foreground-secondary"
          role="status"
        >
          Loading profile activity…
        </p>
      }
    >
      <ProfileContent profile={profile} search={search} />
    </Suspense>
  );
}

async function ProfileContent({
  profile,
  search,
}: {
  profile: PublicProfile;
  search: Record<string, string | string[] | undefined>;
}) {
  const session = await getCurrentSession();
  const avatarUrl = getProfileAvatarUrl(profile.avatarUrl);
  const fields = profileActivityQuerySchema.shape;
  const viewingCollections = search.tab === "collections";
  const tab =
    search.tab === "library" || search.tab === "reviews"
      ? search.tab
      : "ratings";
  const page =
    typeof search.page === "string" && /^\d{1,6}$/.test(search.page)
      ? Math.max(1, Math.min(100_000, Number(search.page)))
      : 1;
  const query: ProfileActivityQuery = {
    tab,
    page: viewingCollections ? 1 : page,
    kind:
      tab === "library" || tab === "ratings"
        ? fields.kind.safeParse(search.kind).data
        : undefined,
    status:
      tab === "library"
        ? fields.status.safeParse(search.status).data
        : undefined,
    ownedOnly: tab === "library" && search.owned === "1",
    category:
      tab === "ratings"
        ? fields.category.safeParse(search.category).data
        : undefined,
  };
  const activity = await getProfileActivity(db, profile.userId, session, query);
  if (!activity) notFound();
  const owner = activity.access === "visible" && activity.owner;
  const collectionInput = {
    page: viewingCollections ? page : 1,
    pageSize: viewingCollections ? 12 : 1,
  };
  const collections =
    activity.access === "visible"
      ? owner
        ? await listCreatedCollectionCards(db, session, collectionInput)
        : await listPublicProfileCollections(
            db,
            profile.userId,
            collectionInput,
            session,
          )
      : null;
  const base = getPublicProfilePath(profile.username);
  const followViewer = session?.user
    ? { userId: session.user.id }
    : { signInHref: getLoginUrl(base) };
  const followCounts = activity.follow.counts;
  const privateActivity =
    activity.access === "private" || !activity.activityPublic;

  return (
    <div className="mx-auto w-full max-w-5xl py-2 sm:py-4">
      <ProfileTabPendingProvider
        serverTab={viewingCollections ? "collections" : tab}
      >
        <article>
          <header className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-4 pb-5 sm:gap-6 sm:pb-7">
            <Avatar
              alt={`${profile.displayName}'s avatar`}
              className="size-16 rounded-full text-6xl sm:size-24 sm:text-8xl"
              fallback={profile.displayName}
              src={avatarUrl}
            />

            <div className="min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <h1 className="wrap-anywhere text-2xl leading-tight font-semibold tracking-tight sm:text-4xl">
                    {profile.displayName}
                  </h1>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground-secondary sm:text-sm">
                    <span className="wrap-anywhere">@{profile.username}</span>
                    {privateActivity && (
                      <span
                        className="inline-flex items-center gap-1 rounded-full border border-border-subtle px-2 py-0.5 text-xs"
                        title={
                          owner
                            ? "Only you can see your activity."
                            : "Only this member can see their activity."
                        }
                      >
                        <LockKeyhole aria-hidden="true" className="size-3" />
                        Private activity
                      </span>
                    )}
                  </div>
                </div>

                {owner ? (
                  <div className="shrink-0">
                    <Link
                      className={buttonVariants({
                        size: "sm",
                        variant: "secondary",
                      })}
                      href="/settings/profile"
                    >
                      Edit profile
                    </Link>
                  </div>
                ) : (
                  <div className="flex items-start gap-1.5">
                    <FollowButton
                      key={`${profile.userId}:${activity.follow.viewerFollowing}`}
                      userId={profile.userId}
                      following={activity.follow.viewerFollowing}
                      viewer={followViewer}
                    />
                    <ReportMenu
                      target={{
                        targetType: "PROFILE",
                        targetId: profile.userId,
                      }}
                      signInHref={session?.user ? undefined : getLoginUrl(base)}
                    >
                      {session?.user?.emailVerified &&
                        session.user.id !== profile.userId && (
                          <UserBlockDialog
                            userId={profile.userId}
                            displayName={profile.displayName}
                          />
                        )}
                    </ReportMenu>
                  </div>
                )}
              </div>

              {profile.bio ? (
                <p className="mt-3 max-w-2xl whitespace-pre-wrap wrap-break-word text-sm leading-relaxed text-foreground-secondary">
                  {profile.bio}
                </p>
              ) : null}

              <p className="mt-2 text-xs text-foreground-secondary">
                Member since {formatJoinedDate(profile.joinedAt)}
              </p>
              {followCounts && (
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  {(["followers", "following"] as const).map((direction) => (
                    <FollowListDialog
                      key={direction}
                      direction={direction}
                      count={followCounts[direction]}
                      userId={profile.userId}
                      viewer={followViewer}
                    />
                  ))}
                </div>
              )}
              {activity.access === "visible" && (
                <ProfileStats
                  activeTab={viewingCollections ? "collections" : tab}
                  baseHref={base}
                  counts={{
                    rated: activity.data.stats.rated,
                    reviews: activity.data.stats.reviews,
                    tracked: activity.data.stats.tracked,
                    collections: collections?.total ?? 0,
                  }}
                />
              )}
            </div>
          </header>
          {activity.access === "private" ? (
            <section className="border-t border-border-subtle py-6">
              <p className="text-center text-sm text-foreground-secondary">
                Only this member can see their profile activity.
              </p>
            </section>
          ) : (
            <ProfileActivityView
              activity={activity}
              base={base}
              now={new Date().getTime()}
              query={query}
              signInHref={
                session?.user ? undefined : getLoginUrl(`${base}?tab=reviews`)
              }
              collections={
                viewingCollections && collections ? (
                  <section aria-label="Collections" className="space-y-5 py-5">
                    <CollectionGrid
                      items={collections.items}
                      showVisibility={owner}
                      empty="No collections to show."
                    />
                    <CollectionPagination
                      base={base}
                      query={{ tab: "collections" }}
                      {...collections}
                    />
                  </section>
                ) : undefined
              }
            />
          )}
        </article>
      </ProfileTabPendingProvider>
    </div>
  );
}

function formatJoinedDate(date: Date): string {
  return new Intl.DateTimeFormat("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}
