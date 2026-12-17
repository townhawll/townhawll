"use client";
import { taxonomyTerm } from "@townhawll/content/taxonomy";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { editorialSlug } from "@townhawll/content/editorial";
import { titlePath } from "@townhawll/content/title-slugs";
import type {
  EditorialReview,
  WatchProviderOption,
} from "@townhawll/content/editorial-contracts";
import {
  acceptedEditorialSubmission,
  editorialIssueStep,
  editorialMediaOptions,
  values,
  selectedFeaturedCrew,
  selectedFeaturedCast,
} from "@townhawll/content/editorial";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import {
  audioLanguageLabel,
  countryName,
} from "@townhawll/integrations/normalization";
import { PreviewImage } from "../content-import/preview-image";
import { ContributorPortrait } from "./contributor-portrait";
import {
  TextField,
  SectionHeading,
  Group,
  EditorButton as Button,
  type SectionProps,
} from "./fields";
import type { DraftGameChildrenData } from "./game-children-section";

function findingLabel(code: string) {
  const labels: Record<string, string> = {
    FEATURED_BIOGRAPHY_REQUIRED:
      "Write and accept a biography for each featured contributor in People & links.",
    FEATURED_BIOGRAPHY_ACCEPTANCE_REQUIRED:
      "Accept the current biography for each featured contributor in People & links.",
    OVERVIEW_SELECTION_REQUIRED:
      "Choose a provider, AI or custom overview in Basics.",
    TAXONOMY_UNAVAILABLE:
      "Remove or replace retired or unavailable taxonomy selections in Classification.",
    TAXONOMY_NOT_APPLICABLE:
      "Choose taxonomy terms applicable to this content type.",
    TAXONOMY_CLASSIFICATION_EVIDENCE_REQUIRED:
      "Yaoi/Yuri requires an explicit anime choice in Basics and a source explicitly classifying the work.",
    TAXONOMY_UNUSED_EVIDENCE:
      "Remove classification evidence for unselected keywords.",
    ANIME_SELECTION_REQUIRED:
      "Choose Yes or No for anime classification in Basics.",
    CANONICAL_TITLE_REQUIRED: "Add a title.",
    INVALID_SLUG: "Use letters, numbers and hyphens in the URL slug.",
    SLUG_TITLE_REQUIRED:
      "Add a usable title with Latin letters or numbers for the catalogue URL.",
    SLUG_RELEASE_YEAR_REQUIRED:
      "Add the original release year (first-air year for a series).",
    SLUG_CONVENTION_MISMATCH:
      "The URL must use the reviewed title and original release year.",
    SLUG_DISAMBIGUATION_REQUIRED:
      "This URL is occupied. A stable identifier will be added when the catalogue title is created.",
    SLUG_IN_USE: "This URL slug is already in use.",
    MISSING_POSTER: "No poster or cover selected.",
    MISSING_HERO: "No hero image selected.",
    EXACT_DUPLICATE: "This title already exists in the catalogue.",
    POSSIBLE_DUPLICATE_REQUIRES_REVIEW: "Review the possible matches below.",
    DUPLICATE_CHECK_INCOMPLETE: "The duplicate check is incomplete. Try again.",
    POSSIBLE_DUPLICATE_EXPLICITLY_RESOLVED:
      "Possible matches marked as distinct.",
    STEAM_SUPPLEMENT_UNAVAILABLE: "Steam details are currently unavailable.",
    EMPTY_REQUIREMENT_TIERS_OMITTED: "Empty requirement rows will be skipped.",
    AGE_RATING_FALLBACK_REVIEW:
      "Review the age rating selected outside the preferred markets or authorities.",
    STEAM_REQUIREMENT_SCOPE_UNCONFIRMED:
      "Some Steam specifications are reference only because their game version or operating system could not be matched.",
  };
  return (
    labels[code] ??
    code
      .toLowerCase()
      .replaceAll("_", " ")
      .replace(/^./, (letter) => letter.toUpperCase())
  );
}
function fieldLabel(path: string) {
  return (path.split(".").at(-1) ?? path)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (letter) => letter.toUpperCase());
}

export function ReviewSection({
  document,
  taxonomy,
  candidate,
  edits,
  onChange,
  review,
  onStep,
  watchProviderOptions = [],
  gameChildrenData,
}: SectionProps & {
  review: EditorialReview | null;
  onStep: (step: number) => void;
  watchProviderOptions?: readonly WatchProviderOption[];
  gameChildrenData?: DraftGameChildrenData | undefined;
}) {
  const accepted = acceptedEditorialSubmission({ ...document, edits });
  const excludedSeasons = new Set(
    (edits.excludedSeasons ?? []).map(providerIdentityKey),
  );
  const media = editorialMediaOptions(document.source, excludedSeasons).filter(
    (option) =>
      accepted.selectedMedia.some(
        (s) => s.key === option.key && s.purpose === option.purpose,
      ),
  );
  const title = candidate.title,
    metadata = title.metadata;
  const release =
    title.primaryReleaseDate.state === "known"
      ? title.primaryReleaseDate.value
      : null;
  const releaseLabel = !release
    ? "Unknown"
    : release.precision === "DAY"
      ? release.date
      : release.precision === "MONTH"
        ? `${release.year}-${String(release.month).padStart(2, "0")}`
        : release.precision === "QUARTER"
          ? `${release.year} Q${release.quarter}`
          : String(release.year);
  const status =
    title.type === "GAME"
      ? title.metadata.releaseStatus
      : title.metadata.status;
  const gameChildren = edits.gameChildren ?? [];
  const gameChildrenByLocalId = new Map(
    gameChildren.map((child) => [child.localId, child]),
  );
  const gameChildIssues =
    review?.errors.filter((issue) => issue.path.includes("gameChildren")) ?? [];
  return (
    <div className="space-y-6">
      <SectionHeading
        title="Review"
        description={
          review?.ready
            ? "Checks passed. This draft has not been imported yet."
            : "Review your selections, then check the draft."
        }
      />
      <Group title="Identity">
        <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
          <div>
            <dt className="text-xs text-foreground-muted">Title</dt>
            <dd className="mt-1">{edits.canonical.title || "Missing"}</dd>
          </div>
          <div>
            <dt className="text-xs text-foreground-muted">
              Catalogue URL preview
            </dt>
            <dd className="mt-1 wrap-break-word">
              {editorialSlug(document)
                ? titlePath(title.type, editorialSlug(document))
                : "Original release year or usable title missing"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-foreground-muted">Release</dt>
            <dd className="mt-1">{releaseLabel}</dd>
          </div>
          <div>
            <dt className="text-xs text-foreground-muted">Status</dt>
            <dd className="mt-1">
              {status.toLowerCase().replaceAll("_", " ")}
            </dd>
          </div>
        </dl>
        <p className="max-w-2xl text-[13px] leading-5 text-foreground-secondary">
          {candidate.title.overview.state === "known"
            ? candidate.title.overview.value.slice(0, 600)
            : "No description supplied."}
        </p>
        <p className="text-xs text-foreground-muted">
          Overview source:{" "}
          {edits.overviewSelection?.source === "PROVIDER"
            ? document.source.title.identity.provider
            : edits.overviewSelection?.source === "AI"
              ? "AI, reviewed by an editor"
              : edits.overviewSelection?.source === "CUSTOM"
                ? "Custom editorial text"
                : "Not selected"}
        </p>
        <Button size="sm" variant="ghost" onClick={() => onStep(1)}>
          Edit basics
        </Button>
      </Group>
      {candidate.title.type === "GAME" && (
        <Group title="Versions, Editions & DLC">
          <p className="text-sm text-foreground-secondary">
            {gameChildren.length
              ? (() => {
                  const versions = gameChildren.filter(
                    ({ content }) => content.destination === "GAME_VERSION",
                  ).length;
                  const editions = gameChildren.filter(
                    ({ content }) => content.destination === "GAME_EDITION",
                  ).length;
                  const dlc = gameChildren.filter(
                    ({ content }) => content.destination === "GAME_ADD_ON",
                  ).length;
                  return `${versions} ${versions === 1 ? "version" : "versions"} · ${editions} ${editions === 1 ? "edition" : "editions"} · ${dlc} DLC`;
                })()
              : "No related content selected. Nothing will be created for this game."}
          </p>
          {gameChildren.length > 0 && (
            <ul className="space-y-2 text-sm">
              {gameChildren.map((child) => {
                const typeLabel =
                  child.content.destination === "GAME_VERSION"
                    ? "Version"
                    : child.content.destination === "GAME_EDITION"
                      ? "Edition"
                      : "DLC";
                return (
                  <li key={child.localId}>
                    <p className="font-medium">
                      {child.content.name || "Unnamed content"}{" "}
                      <span className="text-xs font-normal text-foreground-muted">
                        · {typeLabel}
                      </span>
                    </p>
                    {child.content.destination === "GAME_EDITION" && (
                      <p className="text-xs text-foreground-secondary">
                        Includes base game
                        {child.versionLocalId &&
                          `, ${gameChildrenByLocalId.get(child.versionLocalId)?.content.name ?? "unresolved version"}`}
                        {child.addOnLocalIds.map(
                          (id) =>
                            `, ${gameChildrenByLocalId.get(id)?.content.name ?? "unresolved DLC"}`,
                        )}
                        {(child.content.expansionIds ?? []).map(
                          (id) =>
                            `, ${gameChildrenData?.eligibleExpansions.find((item) => item.id === id)?.name ?? "unresolved expansion"}`,
                        )}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {gameChildIssues.length > 0 && (
            <ul
              className="space-y-1 text-xs text-danger"
              aria-label="Game content review issues"
            >
              {gameChildIssues.map((issue, index) => (
                <li key={`${issue.path}:${index}`}>
                  {issue.path}: {issue.code}
                </li>
              ))}
            </ul>
          )}
          <Button size="sm" variant="ghost" onClick={() => onStep(8)}>
            Edit related content
          </Button>
        </Group>
      )}
      {candidate.title.type !== "GAME" &&
        (["cast", "crew"] as const).map((kind) => {
          const selected =
            kind === "cast"
              ? selectedFeaturedCast(candidate, edits.featuredCast)
              : selectedFeaturedCrew(candidate, edits.featuredCrew);
          return (
            <Group key={kind} title={`Featured ${kind}`}>
              <ol className="space-y-1 text-[13px]">
                {selected.map((member, index) => (
                  <li
                    key={providerIdentityKey(member.person.identity)}
                    className="flex items-center gap-2"
                  >
                    <ContributorPortrait
                      person={member.person}
                      selectedMedia={edits.selectedMedia}
                      name={member.person.name}
                    />
                    <div>
                      {index + 1}. {member.person.name}{" "}
                      <span className="text-foreground-muted">
                        ·{" "}
                        {[
                          ...new Set(
                            member.credits.map(
                              (credit) =>
                                (kind === "cast"
                                  ? credit.characterName
                                  : credit.job) ?? credit.type.toLowerCase(),
                            ),
                          ),
                        ].join(" · ")}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
              {!selected.length && (
                <p className="text-xs text-foreground-muted">
                  No featured {kind} selected.
                </p>
              )}
              <Button size="sm" variant="ghost" onClick={() => onStep(5)}>
                Edit featured {kind}
              </Button>
            </Group>
          );
        })}
      <Group title="Selected media">
        <div className="flex flex-wrap gap-3">
          {media.map((option) => (
            <div
              className={option.purpose === "HERO_ART" ? "w-48" : "w-24"}
              key={`${option.key}:${option.purpose}`}
            >
              <PreviewImage
                hero={option.purpose === "HERO_ART"}
                className="w-full"
                src={providerPreviewImageUrl(option.image)}
                title={option.purpose}
              />
              <p className="mt-1 text-xs text-foreground-muted">
                {option.purpose === "HERO_ART"
                  ? "Hero"
                  : option.purpose === "POSTER"
                    ? "Poster"
                    : "Image"}
              </p>
            </div>
          ))}
        </div>
        <p className="text-sm text-foreground-secondary">
          {media.length} images · {edits.selectedVideos.length} videos · primary
          video {edits.primaryVideoKey ? "selected" : "not selected"}
        </p>
        <Button size="sm" variant="ghost" onClick={() => onStep(2)}>
          Edit media
        </Button>
      </Group>
      <Group title="Metadata summary">
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <p>
            Original title:{" "}
            {title.originalTitle.state === "known"
              ? title.originalTitle.value
              : "Unknown"}
          </p>
          <p>
            Anime:{" "}
            {title.isAnime.state === "known"
              ? title.isAnime.value
                ? "Yes"
                : "No"
              : "Not selected"}
          </p>
          {"originalLanguageCode" in metadata && (
            <>
              <p>
                {"productionCountryCodes" in metadata
                  ? "Production countries"
                  : "Origin countries"}
                :{" "}
                {values(
                  "productionCountryCodes" in metadata
                    ? metadata.productionCountryCodes
                    : metadata.originCountryCodes,
                )
                  .map(countryName)
                  .join(", ") || "Unknown"}
              </p>
              <p>
                Original language:{" "}
                {metadata.originalLanguageCode.state === "known"
                  ? audioLanguageLabel(metadata.originalLanguageCode.value)
                  : "Unknown"}
              </p>
              <p>
                Dubbed audio:{" "}
                {values(metadata.dubbedLanguageCodes)
                  .map(audioLanguageLabel)
                  .join(", ") || "Unknown"}
              </p>
            </>
          )}
          {"primaryLanguageCode" in metadata && (
            <>
              <p>
                Original audio:{" "}
                {metadata.primaryLanguageCode.state === "known"
                  ? audioLanguageLabel(metadata.primaryLanguageCode.value)
                  : "Unknown"}
              </p>
              <p>
                Supported audio:{" "}
                {metadata.audioLanguageCodes
                  ? values(metadata.audioLanguageCodes)
                      .map(audioLanguageLabel)
                      .join(", ") || "Unknown"
                  : "Unknown"}
              </p>
            </>
          )}
          <p>
            Age certifications: {values(title.certifications).length} regional
            source entries
          </p>
          <p>
            Genres:{" "}
            {(edits.canonicalTaxonomy?.genreIds ?? [])
              .map((id) => taxonomyTerm(id, taxonomy?.terms)?.name ?? id)
              .join(", ") || "None selected"}
          </p>
          <p>
            Keywords:{" "}
            {(edits.canonicalTaxonomy?.keywordIds ?? [])
              .map((id) => taxonomyTerm(id, taxonomy?.terms)?.name ?? id)
              .join(", ") || "None selected"}
          </p>
          <p>
            People: {accepted.candidate.people.length} · Credits:{" "}
            {values(accepted.candidate.credits).length}
          </p>
          <p>Companies: {values(candidate.companies).length}</p>
          <p>
            Franchises:{" "}
            {[
              ...values(candidate.franchises),
              ...(edits.catalogueFranchises ?? []),
              ...(edits.externalFranchises ?? []),
              ...(edits.manualFranchises ?? []),
            ]
              .map(({ name }) => name)
              .join(", ") || "None selected"}
          </p>
          <p>
            {candidate.title.type === "GAME"
              ? "Game platforms"
              : "Watch availability entries"}
            :{" "}
            {"game" in candidate
              ? values(candidate.game.platforms).length
              : values(candidate.watchProviders).length +
                (edits.manualWatchProviders?.length ?? 0)}
          </p>
          {title.type !== "GAME" && (
            <details className="py-1 text-xs">
              <summary className="cursor-pointer text-foreground-secondary">
                Watch links
              </summary>
              <ul className="mt-2 space-y-2">
                {values(candidate.watchProviders).map((row, index) => (
                  <li key={`provider:${index}`} className="break-all">
                    {row.name} · {countryName(row.regionCode)} ·{" "}
                    {row.accessType.toLowerCase()}
                    <span className="block text-foreground-muted">
                      {row.watchUrl || "No direct link"}
                    </span>
                  </li>
                ))}
                {(edits.manualWatchProviders ?? []).map((row, index) => (
                  <li key={`manual:${index}`} className="break-all">
                    {watchProviderOptions.find(
                      (option) => option.id === row.watchProviderId,
                    )?.name ?? "Unavailable provider"}{" "}
                    · {countryName(row.regionCode)} ·{" "}
                    {row.accessType.toLowerCase()}
                    <span className="block text-foreground-muted">
                      {row.watchUrl || "No direct link"}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {title.type === "SERIES" && (
            <p>Seasons: {values(candidate.seasons).length}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {[3, 4, 5, 6].map((step) => (
            <Button
              key={step}
              size="sm"
              variant="ghost"
              onClick={() => onStep(step)}
            >
              {
                [
                  "",
                  "",
                  "",
                  "Classification",
                  "Languages",
                  "People",
                  "Additional details",
                ][step]
              }
            </Button>
          ))}
        </div>
      </Group>
      <Group title="Catalogue check">
        {!review ? (
          <p className="text-sm text-foreground-muted">
            Select Check draft to verify duplicates and required fields.
          </p>
        ) : (
          <>
            <p className="text-sm">
              {review.duplicates.exact.length} exact matches ·{" "}
              {review.duplicates.possible.length} possible matches{" "}
              {review.duplicates.truncated ? "· Check incomplete" : ""}
            </p>
            {[...review.duplicates.exact, ...review.duplicates.possible].map(
              (match) => (
                <div
                  className="rounded-md border border-border-default p-3 text-sm"
                  key={match.titleId}
                >
                  <p className="font-medium">{match.title}</p>
                  <p className="mt-1 break-all text-xs text-foreground-muted">
                    {match.titleId} ·{" "}
                    {match.deleted ? "Deleted" : match.publicationStatus}
                  </p>
                  <p className="mt-1 text-xs">
                    {match.evidence
                      .map((e) => `${e.kind}: ${e.value}`)
                      .join(" · ")}
                  </p>
                </div>
              ),
            )}
            {!!review.duplicates.possible.length &&
              !review.duplicates.exact.length &&
              !review.duplicates.truncated && (
                <div className="space-y-3">
                  <TextField
                    label="Why is this a distinct title?"
                    multiline
                    maxLength={500}
                    value={
                      edits.duplicateResolution?.fingerprint ===
                      review.duplicateFingerprint
                        ? edits.duplicateResolution.reason
                        : ""
                    }
                    onChange={(reason) =>
                      onChange({
                        ...edits,
                        duplicateResolution: {
                          fingerprint: review.duplicateFingerprint,
                          reason,
                        },
                      })
                    }
                    help="At least 15 characters. Save and check again."
                  />
                </div>
              )}
          </>
        )}
      </Group>
      {review && (
        <Group title="Checks">
          <div aria-live="polite" className="space-y-3">
            {review.errors.map((issue, index) => (
              <p
                className="flex items-center justify-between gap-3 text-[13px] text-danger"
                key={`e-${index}`}
              >
                {issue.path.endsWith(".biography") &&
                  `${candidate.people[Number(issue.path.split(".")[1])]?.name ?? "Contributor"}: `}
                {findingLabel(issue.code)}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onStep(editorialIssueStep(issue.path))}
                >
                  Fix
                </Button>
              </p>
            ))}
            {!!(review.warnings.length + review.missing.length) && (
              <details className="text-xs text-foreground-muted">
                <summary>
                  Optional details (
                  {review.warnings.length + review.missing.length})
                </summary>
                <div className="mt-2 space-y-1.5">
                  {review.warnings.map((issue, index) => (
                    <p key={index}>{findingLabel(issue.code)}</p>
                  ))}
                  {review.missing.map((path) => (
                    <p key={path}>{fieldLabel(path)} · Not available</p>
                  ))}
                </div>
              </details>
            )}
            {review.ready && (
              <p className="text-sm text-success">
                No blocking issues. Ready for catalogue save.
              </p>
            )}
          </div>
        </Group>
      )}
      <details className="border-t border-border-subtle pt-3 text-xs text-foreground-muted">
        <summary>Source details</summary>
        <div className="space-y-3 pt-3">
          {!!document.generationWarnings.length && (
            <details className="text-xs text-foreground-muted">
              <summary className="cursor-pointer">
                Provider notes ({document.generationWarnings.length})
              </summary>
              <ul className="mt-2 space-y-1">
                {document.generationWarnings.map((issue, index) => (
                  <li key={index}>{findingLabel(issue.code)}</li>
                ))}
              </ul>
            </details>
          )}
          <ul className="space-y-1 text-xs text-foreground-muted">
            {candidate.title.mappings.map((m) => (
              <li
                key={`${m.identity.provider}:${m.identity.entity}:${m.identity.id}`}
              >
                {m.identity.provider} / {m.identity.entity} / {m.identity.id}
              </li>
            ))}
          </ul>
        </div>
      </details>
    </div>
  );
}
