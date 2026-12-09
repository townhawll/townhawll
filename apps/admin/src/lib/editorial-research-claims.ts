import {
  editorialMediaOptions,
  editorialRequirements,
  selectedFeaturedCast,
  selectedFeaturedCrew,
  values,
} from "@townhawll/content/editorial";
import {
  approvedGenres,
  approvedKeywords,
  taxonomyTerm,
} from "@townhawll/content/taxonomy";
import type { CandidateField } from "@townhawll/integrations/contracts";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { videoCandidateKey } from "@townhawll/integrations/selection";
import type { ResearchContext, ResearchGroup } from "./editorial-research";

function value<T>(field: CandidateField<T> | undefined): T | null {
  return field?.state === "known" ? field.value : null;
}

/** Public references only. Never carry query credentials, fragments or server URLs into a prompt. */
function publicReference(raw: string | null | undefined) {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !url.hostname.includes(".") ||
      /^(?:\d|\[)|\.(?:localhost|local|internal|invalid|test|example)$/iu.test(
        url.hostname,
      )
    )
      return undefined;
    if (
      url.search &&
      !(
        url.hostname === "www.youtube.com" &&
        /^\?v=[\w-]{11}$/u.test(url.search)
      )
    )
      return undefined;
    url.hash = "";
    return url.href;
  } catch {
    return undefined;
  }
}

/** Project public, editable facts. Draft records and provider objects never enter the prompt. */
export function editorialClaims({
  candidate,
  document,
  taxonomy,
  watchProviders,
}: ResearchContext) {
  const { title } = candidate;
  const edits = document.edits;
  const selection = edits.canonicalTaxonomy;
  const people = new Map(
    candidate.people.map((person) => [
      providerIdentityKey(person.identity),
      person.name,
    ]),
  );
  const termName = (id: string) => taxonomyTerm(id, taxonomy.terms)?.name;
  const franchises = [
    ...values(candidate.franchises),
    ...(edits.catalogueFranchises ?? []),
    ...(edits.externalFranchises ?? []),
  ].map((row) => ({
    name: row.name,
    ...("type" in row && row.type ? { type: row.type } : {}),
  }));
  const media = editorialMediaOptions(candidate).filter((option) =>
    edits.selectedMedia.some(
      ({ key, purpose }) => key === option.key && purpose === option.purpose,
    ),
  );
  const seasonNumbers = new Map(
    values(candidate.seasons).map((season) => [
      providerIdentityKey(season.identity),
      season.seasonNumber,
    ]),
  );
  const companies = values(candidate.companies).map(
    ({ name, role, countryCode }) => ({ name, role, countryCode }),
  );
  const claims: Partial<Record<ResearchGroup, Record<string, unknown>>> = {
    identity: {
      title: edits.canonical.title,
      originalTitle: value(title.originalTitle),
      aliases: values(title.aliases).map(
        ({ name, languageCode, countryCode }) => ({
          name,
          languageCode,
          countryCode,
        }),
      ),
    },
    overview: { overview: value(title.overview) },
    taxonomy: {
      genres: (selection?.genreIds ?? []).flatMap((id) => termName(id) ?? []),
      keywords: (selection?.keywordIds ?? []).flatMap(
        (id) => termName(id) ?? [],
      ),
      ...(title.type === "GAME" ? {} : { anime: value(title.isAnime) }),
    },
    relationships: { franchises },
    credits: {
      companies,
      credits: values(candidate.credits).flatMap((row) => {
        const person = people.get(providerIdentityKey(row.personIdentity));
        return person
          ? [
              {
                person,
                type: row.type,
                job: row.job,
                department: row.department,
                character: row.characterName,
                displayOrder: row.displayOrder,
                episodeCount: row.episodeCount,
              },
            ]
          : [];
      }),
      people: candidate.people.map((person) => ({
        name: person.name,
        originalName: value(person.originalName),
        aliases: person.aliases,
        biography: value(person.biography),
        birthday: value(person.birthday),
        deathday: value(person.deathday),
        placeOfBirth: value(person.placeOfBirth),
      })),
      ...(title.type !== "GAME"
        ? {
            featuredCast: selectedFeaturedCast(
              candidate,
              edits.featuredCast,
            ).map(({ person }) => person.name),
            featuredCrew: selectedFeaturedCrew(
              candidate,
              edits.featuredCrew,
            ).map(({ person }) => person.name),
          }
        : {}),
    },
    ratings: {
      certifications: values(title.certifications).map(
        ({ certification, system, country, sourceReleaseDate }) => ({
          certification,
          system,
          country,
          sourceReleaseDate,
        }),
      ),
      recordedTownHawllAgeRating:
        value(title.ageRating)?.normalizedAgeRating ?? null,
      selectedCertification:
        value(title.ageRating)?.effectiveCertification ?? null,
      selectedCertificationSystem:
        value(title.ageRating)?.effectiveCertificationSystem ?? null,
      selectedCertificationCountry:
        value(title.ageRating)?.effectiveCertificationCountry ?? null,
    },
    media: {
      artwork: media
        .filter(({ image }) => image.owner.kind === "TITLE")
        .map(({ image, purpose }) => ({
          purpose,
          reference: publicReference(image.sourceUrl),
          width: image.width,
          height: image.height,
        })),
      videos: values(title.videos)
        .filter((video) =>
          edits.selectedVideos.includes(videoCandidateKey(video)),
        )
        .map((video) => ({
          title: video.name,
          type: value(video.type),
          platform: video.platform,
          primary: edits.primaryVideoKey === videoCandidateKey(video),
          reference:
            video.platform === "YouTube" &&
            /^[\w-]{11}$/u.test(video.externalKey)
              ? "https://www.youtube.com/watch?v=" + video.externalKey
              : undefined,
        })),
    },
  };
  if (title.type !== "GAME") {
    const providers = new Map(watchProviders.map(({ id, name }) => [id, name]));
    claims.availability = {
      entries: [
        ...values(candidate.watchProviders).map((row) => ({
          provider: row.name,
          region: row.regionCode,
          access: row.accessType,
          watchUrl: publicReference(row.watchUrl),
        })),
        ...(edits.manualWatchProviders ?? []).flatMap((row) => {
          const name = providers.get(row.watchProviderId);
          return name
            ? [
                {
                  provider: name,
                  region: row.regionCode,
                  access: row.accessType,
                  watchUrl: publicReference(row.watchUrl),
                },
              ]
            : [];
        }),
      ],
    };
    claims.release = {
      releaseDate: value(title.primaryReleaseDate),
      status: title.metadata.status,
      originalLanguage: value(title.metadata.originalLanguageCode),
      spokenLanguages: value(candidate.sourceSpokenLanguageCodes),
      dubbedLanguages: value(title.metadata.dubbedLanguageCodes),
      ...(title.type === "MOVIE"
        ? {
            runtimeMinutes: value(title.metadata.runtimeMinutes),
            productionCountries: value(title.metadata.productionCountryCodes),
          }
        : {
            averageEpisodeRuntime: value(title.metadata.averageEpisodeRuntime),
            lastAirDate: value(title.metadata.lastAirDate),
            seasonCount: value(title.metadata.numberOfSeasons),
            episodeCount: value(title.metadata.numberOfEpisodes),
            originCountries: value(title.metadata.originCountryCodes),
          }),
    };
  }
  if (title.type === "SERIES") {
    claims.seasons = {
      seasons: values(candidate.seasons).map((season) => ({
        number: season.seasonNumber,
        name: season.name,
        firstAirDate: value(season.airDate),
        episodeCount: value(season.episodeCount),
        selectedPoster: publicReference(
          media.find(
            ({ image, purpose }) =>
              image.owner.kind === "SEASON" &&
              purpose === "POSTER" &&
              seasonNumbers.get(providerIdentityKey(image.owner.identity)) ===
                season.seasonNumber,
          )?.image.sourceUrl,
        ),
      })),
    };
  }
  if (title.type === "GAME" && "game" in candidate) {
    const { game } = candidate;
    const platforms = values(game.platforms);
    const platformNames = new Map(
      platforms.map((platform) => [
        providerIdentityKey(platform.identity),
        value(platform.name) ?? value(platform.abbreviation),
      ]),
    );
    claims.release = {
      releaseDate: value(title.primaryReleaseDate),
      releaseStatus: title.metadata.releaseStatus,
      regionalReleases: values(game.releaseEvents).map((row) => ({
        date: value(row.date),
        region: row.region,
        status: row.status,
        platform: row.platformIdentity
          ? platformNames.get(providerIdentityKey(row.platformIdentity))
          : null,
      })),
    };
    claims.technical = {
      gameType: title.metadata.gameType,
      platforms: [...platformNames.values()].filter(Boolean),
      gameModes: value(title.metadata.modes),
      primaryLanguage: value(title.metadata.primaryLanguageCode),
      audioLanguages: value(title.metadata.audioLanguageCodes),
      requirements: editorialRequirements(document).map(
        ({ platform, tier, os, cpu, gpu, ramMb, storageMb, directX }) => ({
          platform,
          tier,
          os,
          cpu,
          gpu,
          ramMb,
          storageMb,
          directX,
        }),
      ),
    };
    const completion = value(game.completionTime);
    if (completion)
      claims.completion = {
        mainStoryMinutes: value(completion.mainStoryMinutes),
        mainPlusExtraMinutes: value(completion.mainPlusExtraMinutes),
        completionistMinutes: value(completion.completionistMinutes),
        sampleCount: value(completion.sampleCount),
      };
    const relations = values(game.relationships).flatMap((relation) => {
      const name = value(relation.relatedName);
      return name
        ? [
            {
              name,
              type: relation.type,
              direction:
                providerIdentityKey(relation.sourceIdentity) ===
                providerIdentityKey(title.identity)
                  ? "outgoing"
                  : "incoming",
            },
          ]
        : [];
    });
    const editionKinds = new Set([
      "DLC",
      "EXPANSION",
      "STANDALONE_EXPANSION",
      "EDITION",
    ]);
    claims.relationships = {
      franchises,
      generalRelationships: relations.filter(
        ({ type }) => !editionKinds.has(type),
      ),
    };
    claims.editions = {
      relatedEditions: relations.filter(({ type }) => editionKinds.has(type)),
    };
  }
  return claims;
}

export function missingResearchFields({
  candidate,
  document,
  taxonomy,
}: ResearchContext) {
  const { title } = candidate;
  const {
    changes,
    completedSteps,
    canonicalTaxonomy,
    catalogueFranchises,
    externalFranchises,
    overviewSelection,
  } = document.edits;
  const fields: { group: ResearchGroup; label: string }[] = [];
  function include(
    group: ResearchGroup,
    label: string,
    field: CandidateField<unknown> | undefined,
    correction?: unknown,
  ) {
    if (
      correction === undefined &&
      (field?.state !== "known" || field.certainty === "INFERRED")
    )
      fields.push({ group, label });
  }

  include(
    "release",
    "original release date and its precision",
    title.primaryReleaseDate,
    changes.title?.primaryReleaseDate,
  );
  include(
    "identity",
    "original title",
    title.originalTitle,
    changes.title?.originalTitle,
  );
  if (!overviewSelection)
    include(
      "overview",
      "spoiler-free overview",
      title.overview,
      changes.title?.overview,
    );
  if (
    !changes.title?.certifications &&
    !values(title.certifications).some(({ certification }) =>
      certification.trim(),
    )
  )
    fields.push({
      group: "ratings",
      label: "official regional certifications",
    });

  // An unreviewed empty selection is a research lead. After the section is
  // completed, an empty selection may be intentional.
  if (!completedSteps.includes(3)) {
    if (
      !canonicalTaxonomy?.genreIds.length &&
      approvedGenres(title.type, taxonomy.terms).length
    )
      fields.push({ group: "taxonomy", label: "genres" });
    if (
      !canonicalTaxonomy?.keywordIds.length &&
      approvedKeywords(title.type, taxonomy.terms).some(
        (term) => term.condition === null,
      )
    )
      fields.push({ group: "taxonomy", label: "discovery keywords" });
  }
  if (
    !completedSteps.includes(5) &&
    !changes.franchises &&
    !catalogueFranchises?.length &&
    !externalFranchises?.length &&
    document.source.franchises.state === "missing"
  )
    fields.push({
      group: "relationships",
      label: "franchise or collection membership, if any",
    });

  if (title.type === "GAME") {
    include(
      "technical",
      "original language",
      title.metadata.primaryLanguageCode,
      changes.gameMetadata?.primaryLanguageCode,
    );
    include(
      "technical",
      "game modes",
      title.metadata.modes,
      changes.gameMetadata?.modes,
    );
    if (
      title.metadata.releaseStatus === "UNKNOWN" &&
      !changes.gameMetadata?.releaseStatus
    )
      fields.push({ group: "release", label: "release status" });
    if ("game" in candidate) {
      include(
        "technical",
        "supported platforms",
        candidate.game.platforms,
        changes.game?.platforms,
      );
      include(
        "completion",
        "source-backed completion-time estimates",
        candidate.game.completionTime,
        changes.game?.completionTime,
      );
      if (
        !completedSteps.includes(5) &&
        !changes.game?.relationships &&
        candidate.game.relationships.state === "missing"
      )
        fields.push({
          group: "relationships",
          label: "documented related titles, if any",
        });
      if (
        !changes.requirements &&
        !editorialRequirements(document).length &&
        values(candidate.game.platforms).some(({ name }) =>
          /\b(?:pc|windows|linux|macos)\b/iu.test(value(name) ?? ""),
        )
      )
        fields.push({
          group: "technical",
          label: "minimum and recommended PC requirements, if published",
        });
    }
  } else {
    const languageEdit =
      title.type === "MOVIE"
        ? changes.movie?.originalLanguageCode
        : changes.series?.originalLanguageCode;
    include(
      "release",
      "original language",
      title.metadata.originalLanguageCode,
      languageEdit,
    );
    include(
      "taxonomy",
      "animation origin and production format for admin anime classification",
      title.isAnime,
      changes.title?.isAnime,
    );
    if (
      title.metadata.status === "UNKNOWN" &&
      !(title.type === "MOVIE" ? changes.movie?.status : changes.series?.status)
    )
      fields.push({ group: "release", label: "production or release status" });
    if (title.type === "MOVIE") {
      include(
        "release",
        "runtime",
        title.metadata.runtimeMinutes,
        changes.movie?.runtimeMinutes,
      );
      include(
        "release",
        "production countries",
        title.metadata.productionCountryCodes,
        changes.movie?.productionCountryCodes,
      );
    } else {
      include(
        "release",
        "average regular-episode runtime and sample coverage",
        title.metadata.averageEpisodeRuntime,
        changes.series?.averageEpisodeRuntime,
      );
      include(
        "release",
        "season count",
        title.metadata.numberOfSeasons,
        changes.series?.numberOfSeasons,
      );
      include(
        "release",
        "episode count",
        title.metadata.numberOfEpisodes,
        changes.series?.numberOfEpisodes,
      );
      include(
        "release",
        "countries of origin",
        title.metadata.originCountryCodes,
        changes.series?.originCountryCodes,
      );
    }
  }
  return fields;
}
