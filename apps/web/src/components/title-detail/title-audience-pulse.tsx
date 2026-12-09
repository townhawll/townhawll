import { getLoginUrl } from "@townhawll/auth";
import { createLogger } from "@townhawll/observability/logger";

import { getCatalogueTitleHref } from "@/components/catalogue";
import { getAudiencePulse } from "@/lib/audience-pulse";
import { getCurrentSession } from "@/lib/current-user";
import { AudiencePulseCard } from "./audience-pulse-card";
import { SectionBlock } from "./section-block";
import type { TitleDetailData } from "./title-detail-types";

const logger = createLogger("web.audience-pulse");

export async function TitleAudiencePulse({ data }: { data: TitleDetailData }) {
  const [session, pulse] = await Promise.all([
    getCurrentSession(),
    getAudiencePulse(data.id).catch(() => {
      logger.warn({ titleId: data.id }, "Could not load Audience Pulse.");
      return null;
    }),
  ]);
  const user = session?.user;
  const verified = Boolean(user?.emailVerified);
  const canRate = verified && user?.status === "ACTIVE";
  const canRemove =
    verified && (user?.status === "ACTIVE" || user?.status === "RESTRICTED");
  const loginHref = getLoginUrl(getCatalogueTitleHref(data.kind, data.slug));

  return (
    <SectionBlock
      className="rounded-xl border border-border-default bg-surface-2 p-4 sm:p-6"
      heading="The Audience Pulse"
      headingId="audience-pulse-heading"
    >
      {pulse ? (
        <AudiencePulseCard
          canRate={canRate}
          canRemove={canRemove}
          initialPulse={pulse}
          key={data.id}
          signInHref={user ? undefined : loginHref}
          verifyHref={
            user && !verified ? "/check-email?reason=unverified" : undefined
          }
        />
      ) : (
        <p className="text-sm text-foreground-secondary">
          Ratings are temporarily unavailable.
        </p>
      )}
    </SectionBlock>
  );
}
