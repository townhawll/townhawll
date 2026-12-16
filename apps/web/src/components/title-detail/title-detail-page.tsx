import { getLoginUrl } from "@townhawll/auth";

import { CatalogueRow, getCatalogueTitleHref } from "@/components/catalogue";
import { ReportDialog } from "@/components/reporting/report-dialog";
import type { LibraryEntryState } from "@/components/library";
import { CastCrewRow } from "./cast-crew-row";
import { TitleAudiencePulse } from "./title-audience-pulse";
import type { TitleDetailData } from "./title-detail-types";
import { TitleFactsPanel, CompanyTagList } from "./title-facts-panel";
import { TitleGameContentSections } from "./title-game-content-section";
import { TitleHero } from "./title-hero";
import { TitleOverviewSection } from "./title-overview-section";
import { TitleReviews, type TitleReviewSearchParams } from "./title-reviews";
import { TitleSeasonsSection } from "./title-seasons-section";

export function TitleDetailPage({
  data,
  initialLibraryState,
  isAuthenticated = false,
  isLibraryBackendAvailable = false,
  reviewQuery,
}: {
  data: TitleDetailData;
  initialLibraryState?: LibraryEntryState | undefined;
  isAuthenticated?: boolean | undefined;
  isLibraryBackendAvailable?: boolean | undefined;
  reviewQuery?: TitleReviewSearchParams | undefined;
}) {
  const developers = data.developers ?? [];
  const publishers = data.publishers ?? [];
  const productionCompanies = data.productionCompanies ?? [];
  const cast = data.cast ?? [];
  const crew = data.crew ?? [];
  const relatedTitles = data.relatedTitles ?? [];

  return (
    <div className="w-full">
      <TitleHero
        data={data}
        initialLibraryState={initialLibraryState}
        isAuthenticated={isAuthenticated}
        isLibraryBackendAvailable={isLibraryBackendAvailable}
      />

      <div className="pt-8 lg:pt-10">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-10 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-9">
            <TitleOverviewSection
              overview={data.overview}
              taxonomyLinks={data.taxonomyLinks}
            />

            <TitleSeasonsSection data={data} />

            {cast.length > 0 ? (
              <div className="border-t border-border-subtle pt-8">
                <CastCrewRow
                  heading="Cast"
                  headingId="title-cast-heading"
                  people={cast}
                />
              </div>
            ) : null}

            {crew.length > 0 ? (
              <div className="border-t border-border-subtle pt-8">
                <CastCrewRow
                  heading="Crew"
                  headingId="title-crew-heading"
                  people={crew}
                />
              </div>
            ) : null}

            {data.kind === "GAME" ? (
              <TitleGameContentSections
                addOns={data.gameAddOns ?? []}
                baseRequirements={data.gameRequirements ?? []}
                editions={data.gameEditions ?? []}
                key={data.id}
                titleId={data.id}
                versions={data.gameVersions ?? []}
              />
            ) : null}

            <TitleAudiencePulse data={data} />
            <TitleReviews data={data} query={reviewQuery} />

            {relatedTitles.length > 0 ? (
              <div className="border-t border-border-subtle pt-8">
                <CatalogueRow heading="Related Titles" items={relatedTitles} />
              </div>
            ) : null}
          </div>

          <aside
            aria-label="Title information"
            className="min-w-0 space-y-8 border-t border-border-subtle pt-8 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8"
          >
            <TitleFactsPanel data={data} />
            <ReportDialog
              target={{ targetType: "TITLE", targetId: data.id }}
              signInHref={
                isAuthenticated
                  ? undefined
                  : getLoginUrl(getCatalogueTitleHref(data.kind, data.slug))
              }
            />

            {data.kind === "GAME" ? (
              <>
                <CompanyTagList
                  companies={developers}
                  heading="Developers"
                  headingId="title-developers-heading"
                />
                <CompanyTagList
                  companies={publishers}
                  heading="Publishers"
                  headingId="title-publishers-heading"
                />
              </>
            ) : (
              <CompanyTagList
                companies={productionCompanies}
                heading="Production Companies"
                headingId="title-production-heading"
              />
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
