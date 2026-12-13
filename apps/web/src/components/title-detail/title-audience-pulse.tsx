import { getLoginUrl } from "@townhawll/auth";
import { createLogger } from "@townhawll/observability/logger";
import { Suspense } from "react";

import { getCatalogueTitleHref } from "@/components/catalogue";
import { getAudiencePulse } from "@/lib/audience-pulse";
import { getCurrentSession } from "@/lib/current-user";
import { AudiencePulseCard } from "./audience-pulse-card";
import { SectionBlock } from "./section-block";
import type { TitleDetailData } from "./title-detail-types";

const logger = createLogger("web.audience-pulse");

export function TitleAudiencePulse({ data }: { data: TitleDetailData }) {
  return (
    <SectionBlock
      className="border-t border-border-subtle pt-6"
      heading="The Audience Pulse"
      headingId="audience-pulse-heading"
    >
      <Suspense
        fallback={
          <p className="text-sm text-foreground-secondary" role="status">
            Loading ratings…
          </p>
        }
      >
        <AudiencePulseContent data={data} />
      </Suspense>
    </SectionBlock>
  );
}

async function AudiencePulseContent({ data }: { data: TitleDetailData }) {
  const [session, pulse] = await Promise.all([
    getCurrentSession(),
    getAudiencePulse(data.id, data.seasonId).catch(() => {
      logger.warn({ titleId: data.id }, "Could not load Audience Pulse.");
      return null;
    }),
  ]);
  const user = session?.user;
  const verified = Boolean(user?.emailVerified);
  const canRate =
    data.engagementOpen === true && verified && user?.status === "ACTIVE";
  const canRemove =
    verified && (user?.status === "ACTIVE" || user?.status === "RESTRICTED");
  const loginHref = getLoginUrl(
    data.engagementHref ?? getCatalogueTitleHref(data.kind, data.slug),
  );

  return pulse ? (
    <AudiencePulseCard
      canRate={canRate}
      canRemove={canRemove}
      initialPulse={pulse}
      key={data.id}
      releasePending={!data.engagementOpen}
      restricted={user?.status === "RESTRICTED"}
      signInHref={user ? undefined : loginHref}
      verifyHref={
        user && !verified ? "/check-email?reason=unverified" : undefined
      }
    />
  ) : (
    <p className="text-sm text-foreground-secondary">
      Ratings are temporarily unavailable.
    </p>
  );
}
