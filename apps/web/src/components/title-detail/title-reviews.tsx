import { getLoginUrl } from "@townhawll/auth";
import {
  getTitleReviews,
  reviewTextLimit,
} from "@townhawll/content/title-reviews";
import { db } from "@townhawll/db";
import { createLogger } from "@townhawll/observability/logger";
import { Suspense } from "react";

import { getCatalogueTitleHref } from "@/components/catalogue";
import { getCurrentSession } from "@/lib/current-user";
import type { TitleDetailData } from "./title-detail-types";
import { TitleReviewsView } from "./title-reviews-view";

export type TitleReviewSearchParams = {
  reviewSort?: string | string[];
  reviewPage?: string | string[];
  reviewSpoilers?: string | string[];
};

const logger = createLogger("web.title-reviews");

export function TitleReviews({
  data,
  query,
}: {
  data: TitleDetailData;
  query?: TitleReviewSearchParams | undefined;
}) {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-foreground-secondary" role="status">
          Loading reviews…
        </p>
      }
    >
      <ReviewsContent data={data} query={query ?? {}} />
    </Suspense>
  );
}

async function ReviewsContent({
  data,
  query,
}: {
  data: TitleDetailData;
  query: TitleReviewSearchParams;
}) {
  const session = await getCurrentSession();
  const page =
    typeof query.reviewPage === "string" && /^\d{1,6}$/.test(query.reviewPage)
      ? Math.min(100_000, Math.max(1, Number(query.reviewPage)))
      : 1;
  const reviews = await getTitleReviews(
    db,
    data.id,
    session,
    {
      page,
      sort:
        query.reviewSort === "oldest" || query.reviewSort === "most-helpful"
          ? query.reviewSort
          : "newest",
      showSpoilers: query.reviewSpoilers === "1",
    },
    data.seasonId,
  ).catch(() => {
    logger.warn({ titleId: data.id }, "Could not load title reviews.");
    return null;
  });
  if (!reviews) {
    return (
      <p className="text-sm text-foreground-secondary">
        Reviews are temporarily unavailable.
      </p>
    );
  }

  const user = session?.user;
  const verified = Boolean(user?.emailVerified);
  const canWrite = Boolean(
    data.engagementOpen &&
    reviews.viewer &&
    verified &&
    user?.status === "ACTIVE",
  );
  const canDelete =
    verified && (user?.status === "ACTIVE" || user?.status === "RESTRICTED");
  const href =
    data.engagementHref ?? getCatalogueTitleHref(data.kind, data.slug);
  return (
    <TitleReviewsView
      canDelete={canDelete}
      canWrite={canWrite}
      key={data.id}
      now={new Date().getTime()}
      onboardingHref={
        verified && user?.status === "ACTIVE" && !reviews.viewer
          ? "/onboarding"
          : undefined
      }
      reviews={reviews}
      releasePending={!data.engagementOpen}
      restricted={user?.status === "RESTRICTED"}
      signInHref={user ? undefined : getLoginUrl(href)}
      textLimit={reviewTextLimit}
      titleId={data.id}
      seasonId={data.seasonId}
      verifyHref={
        user && !verified ? "/check-email?reason=unverified" : undefined
      }
    />
  );
}
