import { audiencePulseCategories } from "@townhawll/content/audience-pulse";
import type {
  ProfileActivity,
  ProfileActivityQuery,
} from "@townhawll/content/profile-activity";
import { Badge, buttonVariants } from "@townhawll/ui";
import Link from "next/link";

import {
  formatCatalogueMetaParts,
  getCatalogueTitleHref,
  TitleArtwork,
  TitleCard,
} from "@/components/catalogue";
import { LIBRARY_STATUS_LABELS } from "@/components/library/library-helpers";
import {
  ReviewRatingBadge,
  TitleReviewRow,
} from "@/components/title-detail/title-review-row";
import { toCatalogueTitleItem } from "@/lib/public-catalogue-adapters";

import { ProfileActivitySelect } from "./profile-activity-select";
import { ProfileTabContentSlot, ProfileTabLink } from "./profile-tab-pending";

type Activity = Extract<NonNullable<ProfileActivity>, { access: "visible" }>;
type TabData<T extends Activity["data"]["tab"]> = Extract<
  Activity["data"],
  { tab: T }
>;
type CardEntry = TabData<"library" | "ratings">["items"][number];

const tabs = [
  { value: "ratings", label: "Ratings" },
  { value: "reviews", label: "Reviews" },
  { value: "library", label: "Library" },
  { value: "collections", label: "Collections" },
] as const;

const kinds = [
  { value: "all", label: "All titles" },
  { value: "GAME", label: "Games" },
  { value: "MOVIE", label: "Movies" },
  { value: "SERIES", label: "Shows" },
] as const;

const emptyMessages = {
  ratings: "No ratings match these filters.",
  reviews: "No written reviews yet.",
  library: "No library entries match these filters.",
};

function profileHref(base: string, query: ProfileActivityQuery) {
  const parameters = new URLSearchParams();
  if (query.tab && query.tab !== "ratings") parameters.set("tab", query.tab);
  if (query.kind) parameters.set("kind", query.kind);
  if (query.status) parameters.set("status", query.status);
  if (query.ownedOnly) parameters.set("owned", "1");
  if (query.category) parameters.set("category", query.category);
  if (query.page && query.page > 1) parameters.set("page", String(query.page));
  const suffix = parameters.toString();
  return suffix ? `${base}?${suffix}` : base;
}

function ProfilePosters({ entries }: { entries: readonly CardEntry[] }) {
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-6 min-[480px]:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5">
      {entries.map((entry) => {
        const item = toCatalogueTitleItem(entry.title);
        return (
          <li className="flex min-w-0 flex-col" key={item.id}>
            <TitleCard
              className="grow"
              item={item}
              sizes="(min-width: 1024px) 200px, (min-width: 480px) 30vw, 45vw"
              titleLines={2}
            />
            <div className="mt-2 flex flex-col items-start gap-1.5">
              {"status" in entry && (
                <div className="flex flex-wrap gap-1.5">
                  {entry.status && (
                    <Badge variant="neutral">
                      {LIBRARY_STATUS_LABELS[entry.status]}
                    </Badge>
                  )}
                  {entry.owned && <Badge variant="neutral">Owned</Badge>}
                </div>
              )}
              <ReviewRatingBadge rating={entry.rating} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ProfileReviews({
  entries,
  now,
  owner,
  signInHref,
}: {
  entries: TabData<"reviews">["items"];
  now: number;
  owner: boolean;
  signInHref?: string | undefined;
}) {
  return (
    <ul className="divide-y divide-border-subtle">
      {entries.map(({ title, ...review }) => {
        const item = toCatalogueTitleItem(title);
        const href = getCatalogueTitleHref(item.kind, item.slug);
        return (
          <li
            className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-3 py-5 first:pt-0 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-5"
            key={`${review.id}:${review.updatedAt}`}
          >
            <Link
              aria-label={`View ${item.title}`}
              className="block rounded-md"
              href={href}
            >
              <TitleArtwork
                alt=""
                aspectRatio="portrait"
                kind={item.kind}
                sizes="(min-width: 640px) 112px, 72px"
                src={item.artworkUrl}
              />
            </Link>
            <TitleReviewRow
              now={now}
              review={review}
              isOwn={owner}
              signInHref={signInHref}
              titleId={title.id}
              titleLink={{
                href,
                label: item.title,
                metadata: formatCatalogueMetaParts(item, {
                  showKind: true,
                }).join(" · "),
              }}
            />
          </li>
        );
      })}
    </ul>
  );
}

export function ProfileActivityView({
  activity,
  base,
  query,
  now,
  collections,
  signInHref,
}: {
  activity: Activity;
  base: string;
  query: ProfileActivityQuery;
  now: number;
  signInHref?: string | undefined;
  collections?: React.ReactNode;
}) {
  const { data, owner } = activity;
  if (data.tab === "overview") return null;
  const link = (params: ProfileActivityQuery) => profileHref(base, params);
  const change = (params: ProfileActivityQuery) =>
    link({ ...query, ...params, page: 1 });
  const tabLabel = tabs.find(({ value }) => value === data.tab)?.label;
  const active = collections ? "collections" : data.tab;

  return (
    <>
      <nav
        aria-label="Profile sections"
        className="flex flex-wrap gap-x-5 border-b border-border-subtle sm:gap-x-8"
      >
        {tabs.map(({ value, label }) => (
          <ProfileTabLink
            href={
              value === "collections"
                ? `${base}?tab=collections`
                : link({ tab: value })
            }
            key={value}
            label={label}
            serverActive={active === value}
            tab={value}
          />
        ))}
      </nav>

      <ProfileTabContentSlot>
        {collections ?? (
          <section aria-label={tabLabel} className="space-y-5 py-5">
            {data.tab !== "reviews" && (
              <div className="flex flex-wrap items-center gap-2">
                <ProfileActivitySelect
                  label="Content type"
                  options={kinds.map((option) => ({
                    ...option,
                    href: change({
                      kind: option.value === "all" ? undefined : option.value,
                      ownedOnly: false,
                    }),
                  }))}
                  value={query.kind ?? "all"}
                />
                {data.tab === "library" ? (
                  <>
                    <ProfileActivitySelect
                      label="Tracking status"
                      options={[
                        {
                          label: "All statuses",
                          value: "all",
                          href: change({ status: undefined }),
                        },
                        ...Object.entries(LIBRARY_STATUS_LABELS).map(
                          ([value, label]) => ({
                            label,
                            value,
                            href: change({
                              status: value as NonNullable<
                                ProfileActivityQuery["status"]
                              >,
                            }),
                          }),
                        ),
                      ]}
                      value={query.status ?? "all"}
                    />
                    <Link
                      aria-current={query.ownedOnly ? "true" : undefined}
                      className={buttonVariants({
                        size: "sm",
                        variant: query.ownedOnly ? "primary" : "secondary",
                      })}
                      href={change({
                        kind: undefined,
                        status: undefined,
                        ownedOnly: !query.ownedOnly,
                      })}
                    >
                      Owned Games
                    </Link>
                    {owner && (
                      <Link
                        className="ml-auto py-1 text-xs text-foreground-secondary hover:underline"
                        href="/library"
                      >
                        My Library
                      </Link>
                    )}
                  </>
                ) : (
                  <ProfileActivitySelect
                    label="Rating category"
                    options={[
                      {
                        label: "All categories",
                        value: "all",
                        href: change({ category: undefined }),
                      },
                      ...audiencePulseCategories.map(({ category, label }) => ({
                        label,
                        value: category,
                        href: change({ category }),
                      })),
                    ]}
                    value={query.category ?? "all"}
                  />
                )}
              </div>
            )}
            {data.items.length === 0 ? (
              <p className="py-8 text-center text-sm text-foreground-secondary">
                {emptyMessages[data.tab]}
              </p>
            ) : data.tab === "reviews" ? (
              <ProfileReviews
                entries={data.items}
                now={now}
                owner={owner}
                signInHref={signInHref}
              />
            ) : (
              <ProfilePosters entries={data.items} />
            )}
            {data.paging.pageCount > 1 && (
              <nav
                aria-label="Profile pages"
                className="flex flex-wrap items-center justify-center gap-3 pt-2 text-xs"
              >
                {data.paging.page > 1 && (
                  <Link
                    className="hover:underline"
                    href={link({ ...query, page: data.paging.page - 1 })}
                  >
                    Previous
                  </Link>
                )}
                <span className="text-foreground-secondary">
                  Page {data.paging.page} of {data.paging.pageCount}
                </span>
                {data.paging.page < data.paging.pageCount && (
                  <Link
                    className="hover:underline"
                    href={link({ ...query, page: data.paging.page + 1 })}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </section>
        )}
      </ProfileTabContentSlot>
    </>
  );
}
