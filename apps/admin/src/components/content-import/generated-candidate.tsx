import { Badge } from "@townhawll/ui";
import { ExternalLink, FileCheck2 } from "lucide-react";
import type { EditorialCandidateHandoff } from "@townhawll/content/discovery-contracts";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import type { CandidateField } from "@townhawll/integrations/contracts";
import { PreviewImage } from "./preview-image";
import { certificationLabels } from "./presentation";

function list<T>(field: CandidateField<T[]>): T[] {
  return field.state === "known" ? field.value : [];
}
function field(value: CandidateField<string | number | string[]>): string {
  return value.state === "known"
    ? Array.isArray(value.value)
      ? value.value.join(", ") || "None provided"
      : String(value.value)
    : "Unknown";
}
function videoUrl(platform: string, key: string): string | null {
  if (platform.toLowerCase() === "youtube" && /^[A-Za-z0-9_-]{11}$/.test(key))
    return `https://www.youtube.com/watch?v=${key}`;
  if (platform.toLowerCase() === "vimeo" && /^[1-9]\d{0,11}$/.test(key))
    return `https://vimeo.com/${key}`;
  return null;
}

export function GeneratedCandidate({
  handoff,
}: Readonly<{ handoff: EditorialCandidateHandoff }>) {
  const source = handoff.candidate,
    title = source.title,
    recommendations = source.recommendations;
  const metadata =
    title.type === "MOVIE"
      ? [
          ["Status", title.metadata.status],
          ["Runtime (minutes)", field(title.metadata.runtimeMinutes)],
          ["Original audio", field(title.metadata.originalLanguageCode)],
          ["Verified dubbed audio", field(title.metadata.dubbedLanguageCodes)],
        ]
      : title.type === "SERIES"
        ? [
            ["Status", title.metadata.status],
            ["Seasons", field(title.metadata.numberOfSeasons)],
            ["Episodes", field(title.metadata.numberOfEpisodes)],
            ["Original audio", field(title.metadata.originalLanguageCode)],
            [
              "Verified dubbed audio",
              field(title.metadata.dubbedLanguageCodes),
            ],
          ]
        : [
            ["Release status", title.metadata.releaseStatus],
            ["Category", title.metadata.gameType],
            ["Modes", field(title.metadata.modes)],
            ["Primary language", field(title.metadata.primaryLanguageCode)],
          ];
  const certifications = list(title.certifications);
  const ratingLabels = certificationLabels(certifications);
  const platforms = "game" in source ? list(source.game.platforms) : [];
  return (
    <section
      aria-labelledby="generated-candidate-heading"
      className="mt-7 border-t border-border-default pt-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <FileCheck2 aria-hidden="true" className="size-4 text-accent" />
        <h2
          className="text-base font-semibold"
          id="generated-candidate-heading"
        >
          Generated Candidate
        </h2>
        <Badge>Not saved</Badge>
      </div>
      <p className="mt-2 text-sm leading-6 text-foreground-secondary">
        The supported provider data is ready for inspection. The editorial
        editor is not available yet. This candidate is not saved and will clear
        if you refresh or leave this page.
      </p>
      <p className="mt-2 text-xs text-foreground-muted">
        Nothing has been approved, imported, uploaded or published.
      </p>
      <details className="mt-4 border-t border-border-subtle py-3" open>
        <summary className="cursor-pointer text-sm font-medium">
          Metadata
        </summary>
        <dl className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {metadata.map(([name, value]) => (
            <div key={name}>
              <dt className="text-xs text-foreground-muted">{name}</dt>
              <dd className="mt-0.5 wrap-break-word text-sm">
                {value?.replaceAll("_", " ")}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-foreground-secondary">
          Genres:{" "}
          {list(source.genres)
            .map((item) => item.name)
            .join(", ") || "Unknown"}
        </p>
        {!!platforms.length && (
          <p className="mt-2 text-sm text-foreground-secondary">
            Platforms:{" "}
            {platforms.map((platform) => field(platform.name)).join(", ")}
          </p>
        )}
        <p className="mt-2 text-sm text-foreground-secondary">
          Certifications: {ratingLabels.slice(0, 6).join(" · ") || "Unknown"}
        </p>
        {ratingLabels.length > 6 && (
          <details className="mt-2 text-xs text-foreground-secondary">
            <summary className="cursor-pointer">
              All regional certifications ({ratingLabels.length})
            </summary>
            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
              {ratingLabels.map((label) => (
                <li key={label}>{label}</li>
              ))}
            </ul>
          </details>
        )}
      </details>
      <details className="border-t border-border-subtle py-3">
        <summary className="cursor-pointer text-sm font-medium">
          Companies, people & relationships
        </summary>
        <ul className="mt-3 space-y-2 text-sm text-foreground-secondary">
          {list(source.companies).map((company, index) => (
            <li key={index}>
              {company.name}{" "}
              <span className="text-foreground-muted">
                — {company.role.replaceAll("_", " ")}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-foreground-secondary">
          Franchises:{" "}
          {list(source.franchises)
            .map((item) => item.name)
            .join(", ") || "Unknown"}
        </p>
        {source.people.length ? (
          <>
            <p className="mt-3 text-xs text-foreground-muted">
              People ({source.people.length}); showing up to 20
            </p>
            <p className="mt-1 text-sm text-foreground-secondary">
              {source.people
                .slice(0, 20)
                .map((person) => person.name)
                .join(", ")}
            </p>
            <p className="mt-2 text-xs text-foreground-muted">
              {list(source.credits).length} role-specific credits preserved.
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-foreground-muted">
            No supported people data.
          </p>
        )}
        {"game" in source && (
          <ul className="mt-3 space-y-2 text-xs text-foreground-secondary">
            {list(source.game.relationships).map((relation, index) => (
              <li className="wrap-break-word" key={index}>
                {relation.type.replaceAll("_", " ")}:{" "}
                {relation.relatedName.state === "known"
                  ? relation.relatedName.value
                  : `${relation.targetIdentity.provider} ${relation.targetIdentity.id}`}
              </li>
            ))}
          </ul>
        )}
        {!!list(source.seasons).length && (
          <p className="mt-3 text-sm text-foreground-secondary">
            Seasons:{" "}
            {list(source.seasons)
              .map(
                (season) =>
                  `${season.seasonNumber}: ${season.name ?? "Unnamed"}`,
              )
              .join(" · ")}
          </p>
        )}
      </details>
      <details className="border-t border-border-subtle py-3">
        <summary className="cursor-pointer text-sm font-medium">
          Media & video recommendations
        </summary>
        <p className="mt-3 text-xs leading-5 text-foreground-muted">
          Recommendations are suggestions. Eligible alternatives remain
          available for future editorial selection.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-[6rem_minmax(0,1fr)]">
          <div>
            <PreviewImage
              className="w-24"
              src={
                recommendations?.poster.recommended
                  ? providerPreviewImageUrl(
                      recommendations.poster.recommended.candidate,
                    )
                  : null
              }
              title={`${title.title} recommended poster`}
            />
            <p className="mt-1 text-xs text-foreground-muted">Poster / cover</p>
          </div>
          <div>
            <PreviewImage
              hero
              src={
                recommendations?.hero.recommended
                  ? providerPreviewImageUrl(
                      recommendations.hero.recommended.candidate,
                      "preview",
                    )
                  : null
              }
              title={`${title.title} recommended hero`}
            />
            <p className="mt-1 text-xs text-foreground-muted">Hero</p>
          </div>
        </div>
        {recommendations && (
          <>
            <p className="mt-3 text-xs text-foreground-secondary">
              {recommendations.poster.alternatives.length} poster alternatives ·{" "}
              {recommendations.hero.alternatives.length} hero alternatives ·{" "}
              {recommendations.video.alternatives.length} video alternatives
            </p>
            <ul className="mt-3 space-y-2 text-xs text-foreground-secondary">
              {[
                ...recommendations.poster.alternatives,
                ...recommendations.hero.alternatives,
              ]
                .slice(0, 20)
                .map((image, index) => (
                  <li key={index}>
                    <a
                      className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground"
                      href={image.candidate.sourceUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {image.purpose === "POSTER" ? "Poster" : "Hero"}:{" "}
                      {image.candidate.providerAssetId ??
                        image.candidate.sourceType}
                      <ExternalLink aria-hidden="true" className="size-3" />
                      <span className="sr-only">(opens a new tab)</span>
                    </a>
                    {image.reviewReasons.length ? (
                      <p className="mt-1 text-foreground-muted">
                        {image.reviewReasons.join(" ")}
                      </p>
                    ) : null}
                  </li>
                ))}
            </ul>
            <ul className="mt-4 space-y-2 text-sm">
              {[
                recommendations.video.recommended,
                ...recommendations.video.alternatives,
              ]
                .filter((entry) => entry !== null)
                .slice(0, 12)
                .map((entry) => {
                  const url = videoUrl(
                    entry.candidate.platform,
                    entry.candidate.externalKey,
                  );
                  return (
                    <li className="wrap-break-word" key={entry.key}>
                      {url ? (
                        <a
                          className="underline underline-offset-4"
                          href={url}
                          rel="noreferrer"
                          target="_blank"
                        >
                          {entry.candidate.name ?? "Provider video"}
                          <span className="sr-only"> (opens a new tab)</span>
                        </a>
                      ) : (
                        "Unsupported video link"
                      )}
                      <span className="ml-2 text-xs text-foreground-muted">
                        {entry.state === "RECOMMENDED"
                          ? "Suggested primary"
                          : "Alternative"}{" "}
                        · {entry.category}
                      </span>
                    </li>
                  );
                })}
            </ul>
            {!recommendations.video.recommended && (
              <p className="mt-3 text-xs text-foreground-muted">
                No automatic primary video recommendation.
              </p>
            )}
            <p className="mt-3 text-xs text-foreground-muted">
              {recommendations.poster.rejected.length +
                recommendations.hero.rejected.length}{" "}
              rejected image candidates and{" "}
              {recommendations.video.rejected.length} rejected videos retain
              their reasons in the candidate.
            </p>
          </>
        )}
      </details>
      {handoff.gameSupplement && (
        <details className="border-t border-border-subtle py-3">
          <summary className="cursor-pointer text-sm font-medium">
            Steam supplementary requirements
          </summary>
          <p className="mt-2 text-xs text-foreground-muted">
            Confirmed Steam app {handoff.gameSupplement.identity.id}; does not
            replace IGDB identity.
          </p>
          {list(handoff.gameSupplement.systemRequirements).map(
            (requirement) => (
              <div
                className="mt-3"
                key={`${requirement.platform}:${requirement.tier}`}
              >
                <h3 className="text-xs font-medium">
                  {requirement.platform} · {requirement.tier}
                </h3>
                <p className="mt-1 whitespace-pre-line wrap-break-word text-xs leading-5 text-foreground-secondary">
                  {requirement.rawText}
                </p>
              </div>
            ),
          )}
        </details>
      )}
      <details className="border-t border-border-subtle py-3">
        <summary className="cursor-pointer text-sm font-medium">
          Warnings, missing data & sources
        </summary>
        <ul className="mt-3 space-y-2 text-xs">
          {handoff.validation.errors.map((issue, index) => (
            <li className="text-danger" key={`error-${index}`}>
              {issue.code.replaceAll("_", " ")} · {issue.path}
            </li>
          ))}
          {handoff.validation.warnings.map((issue, index) => (
            <li className="text-warning" key={`warning-${index}`}>
              {issue.code.replaceAll("_", " ")} · {issue.path}
            </li>
          ))}
          {handoff.validation.missing.map((path) => (
            <li className="text-foreground-muted" key={path}>
              Missing: {path}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-foreground-muted">
          Canonical name, slug and final selections still require editorial
          review.
        </p>
        <ul className="mt-3 space-y-1 text-xs text-foreground-secondary">
          {title.mappings.map((mapping) => (
            <li
              className="break-all"
              key={`${mapping.identity.provider}:${mapping.identity.entity}:${mapping.identity.id}`}
            >
              {mapping.identity.provider} / {mapping.identity.entity} /{" "}
              {mapping.identity.id} — fetched{" "}
              {new Date(mapping.fetchedAt).toLocaleString()}
            </li>
          ))}
        </ul>
        {!!source.issues.length && (
          <p className="mt-3 text-xs text-warning">
            Unavailable sections:{" "}
            {source.issues
              .map((issue) => `${issue.section} (${issue.code})`)
              .join(" · ")}
          </p>
        )}
      </details>
    </section>
  );
}
