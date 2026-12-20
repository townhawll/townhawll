import type { Prisma } from "@townhawll/db";
import type {
  CandidateField,
  releaseDateSchema,
} from "@townhawll/integrations/contracts";
import { touchFranchises } from "../franchise-membership.ts";
import {
  providerIdentityKey,
  providerMappingKey,
} from "@townhawll/integrations/identity";
import {
  mediaCandidateKey,
  videoCandidateKey,
} from "@townhawll/integrations/selection";
import type { z } from "zod";
import type { ValidatedImportSubmission } from "../validation.ts";
import type { TaxonomySnapshot } from "../taxonomy/index.ts";
import { reserveSelectedArtwork } from "../catalogue-media.ts";
import { claimCatalogueProviderIdentities } from "../provider-identity-repository.ts";
import { originalReleaseYear, normalizeTitleSlugName } from "../title-slugs.ts";
import { EditorialDraftError, type EditorialDocument } from "./contracts.ts";
import {
  createManualCatalogueFranchise,
  findCatalogueFranchiseByName,
} from "./franchise-discovery.ts";
import {
  editorialRequirements,
  editorialSeasonPromotion,
  values,
} from "./document.ts";
import {
  watchProviderMatchesIdentity,
  watchUrlError,
} from "../watch-availability.ts";

type Tx = Prisma.TransactionClient;
type Candidate = ValidatedImportSubmission["candidate"];
type ReleaseDate = z.infer<typeof releaseDateSchema>;

function known<T>(field: CandidateField<T> | undefined): T | undefined {
  return field?.state === "known" ? field.value : undefined;
}

function date(value: string | undefined) {
  return value ? new Date(value + "T00:00:00Z") : null;
}

function release(field: CandidateField<ReleaseDate>) {
  const value = known(field);
  return {
    day: value?.precision === "DAY" ? date(value.date) : null,
    partial: value && value.precision !== "DAY" ? value : undefined,
  };
}

export function canonicalTitleData(
  id: string,
  slug: string,
  submission: ValidatedImportSubmission,
) {
  const { candidate, canonical } = submission;
  const title = candidate.title;
  const rating = known(title.ageRating);
  const released = release(title.primaryReleaseDate);
  const data: Prisma.TitleCreateInput = {
    id,
    slug,
    type: title.type,
    title: canonical.title,
    originalTitle: known(title.originalTitle) ?? null,
    overview: known(title.overview) ?? null,
    primaryReleaseDate: released.day,
    ...(released.partial ? { partialReleaseDate: released.partial } : {}),
    isAnime: known(title.isAnime) ?? false,
    normalizedAgeRating: rating?.normalizedAgeRating ?? null,
    effectiveCertification: rating?.effectiveCertification ?? null,
    effectiveCertificationSystem: rating?.effectiveCertificationSystem ?? null,
    effectiveCertificationCountry:
      rating?.effectiveCertificationCountry ?? null,
    ageRatingSource: rating?.source ?? "AUTOMATIC",
    publicationStatus: "DRAFT",
    reviewStatus: "APPROVED",
    aliases: {
      createMany: {
        data: values(title.aliases).map((alias) => ({
          name: alias.name,
          normalizedKey: alias.normalizedKey,
          languageCode: alias.languageCode,
          provider: alias.provenance.identity.provider,
        })),
        skipDuplicates: true,
      },
    },
  };
  switch (title.type) {
    case "MOVIE":
      data.movie = {
        create: {
          status: title.metadata.status,
          runtimeMinutes: known(title.metadata.runtimeMinutes) ?? null,
          originalLanguageCode:
            known(title.metadata.originalLanguageCode) ?? null,
          dubbedLanguageCodes: values(title.metadata.dubbedLanguageCodes),
          productionCountryCodes: values(title.metadata.productionCountryCodes),
        },
      };
      break;
    case "SERIES":
      data.series = {
        create: {
          status: title.metadata.status,
          lastAirDate: date(known(title.metadata.lastAirDate)),
          averageEpisodeRuntime:
            known(title.metadata.averageEpisodeRuntime) ?? null,
          numberOfSeasons: known(title.metadata.numberOfSeasons) ?? null,
          numberOfEpisodes: known(title.metadata.numberOfEpisodes) ?? null,
          originalLanguageCode:
            known(title.metadata.originalLanguageCode) ?? null,
          dubbedLanguageCodes: values(title.metadata.dubbedLanguageCodes),
          originCountryCodes: values(title.metadata.originCountryCodes),
        },
      };
      break;
    case "GAME":
      data.game = {
        create: {
          releaseStatus: title.metadata.releaseStatus,
          gameType: title.metadata.gameType,
          primaryLanguageCode:
            known(title.metadata.primaryLanguageCode) ?? null,
          audioLanguageCodes: known(title.metadata.audioLanguageCodes) ?? [],
          modes: values(title.metadata.modes),
        },
      };
      break;
  }
  return data;
}

async function persistPeople(
  tx: Tx,
  titleId: string,
  candidate: Candidate,
  document: EditorialDocument,
) {
  const personIds = new Map<string, string>();
  const referenced = new Set(
    values(candidate.credits).map(({ personIdentity }) =>
      providerIdentityKey(personIdentity),
    ),
  );
  for (const person of candidate.people) {
    const key = providerIdentityKey(person.identity);
    if (!referenced.has(key)) continue;
    personIds.set(key, await resolveCataloguePerson(tx, person));
  }
  const ranks = {
    CAST: new Map(
      (document.edits.featuredCast ?? []).map((identity, index) => [
        providerIdentityKey(identity),
        index,
      ]),
    ),
    CREW: new Map(
      (document.edits.featuredCrew ?? []).map((identity, index) => [
        providerIdentityKey(identity),
        index,
      ]),
    ),
  };
  const ranked = new Set<string>();
  const credits = values(candidate.credits).map((credit) => {
    const key = providerIdentityKey(credit.personIdentity);
    const personId = personIds.get(key);
    if (!personId) throw new EditorialDraftError("IMPORT_RELATION_CONFLICT");
    const category = credit.type === "CAST" ? "CAST" : "CREW";
    const rankKey = category + ":" + key;
    const featuredOrder = ranked.has(rankKey)
      ? null
      : (ranks[category].get(key) ?? null);
    if (featuredOrder !== null) ranked.add(rankKey);
    return {
      titleId,
      personId,
      type: credit.type,
      characterName: credit.characterName,
      job: credit.job,
      department: credit.department,
      displayOrder: credit.displayOrder,
      featuredOrder,
    };
  });
  if (credits.length) await tx.credit.createMany({ data: credits });
  return personIds;
}

export async function resolveCataloguePerson(
  tx: Tx,
  person: Candidate["people"][number],
) {
  const mapping = {
    provider: person.identity.provider,
    providerPersonId: person.identity.id,
  };
  const existing = await tx.personProviderMapping.findUnique({
    where: { provider_providerPersonId: mapping },
    select: { personId: true },
  });
  if (existing) return existing.personId;
  const created = await tx.person.create({
    data: {
      name: person.name,
      biography: known(person.biography) ?? null,
      birthday: date(known(person.birthday)),
      deathday: date(known(person.deathday)),
      placeOfBirth: known(person.placeOfBirth) ?? null,
      mappings: { create: mapping },
    },
    select: { id: true },
  });
  return created.id;
}

async function persistGroups(
  tx: Tx,
  titleId: string,
  submission: ValidatedImportSubmission,
  taxonomy: TaxonomySnapshot,
) {
  const { candidate, canonicalTaxonomy } = submission;
  const taxonomyIds = new Map(
    taxonomy.terms.map((term) => [term.id, term.databaseId]),
  );
  function taxonomyId(stableId: string) {
    const id = taxonomyIds.get(stableId);
    if (!id) throw new EditorialDraftError("NOT_READY");
    return id;
  }
  if (canonicalTaxonomy.genreIds.length)
    await tx.titleGenre.createMany({
      data: canonicalTaxonomy.genreIds.map((id) => ({
        titleId,
        genreId: taxonomyId(id),
      })),
    });
  if (canonicalTaxonomy.keywordIds.length)
    await tx.titleKeyword.createMany({
      data: canonicalTaxonomy.keywordIds.map((id) => ({
        titleId,
        keywordId: taxonomyId(id),
      })),
    });

  for (const company of values(candidate.companies)) {
    const scoped = providerMappingKey(company.identity);
    const mapping = {
      provider: scoped.provider,
      providerCompanyId: scoped.providerId,
    };
    const existing = await tx.companyProviderMapping.findUnique({
      where: { provider_providerCompanyId: mapping },
      select: { companyId: true },
    });
    const companyId =
      existing?.companyId ??
      (
        await tx.company.create({
          data: { name: company.name, mappings: { create: mapping } },
          select: { id: true },
        })
      ).id;
    await tx.titleCompany.createMany({
      data: [{ titleId, companyId, role: company.role }],
      skipDuplicates: true,
    });
  }

  const franchiseIds = new Set<string>();
  for (const row of submission.catalogueFranchises ?? []) {
    const existing = await tx.franchise.findUnique({
      where: { id: row.id },
      select: { name: true },
    });
    if (!existing || existing.name !== row.name)
      throw new EditorialDraftError("IMPORT_RELATION_CONFLICT");
    franchiseIds.add(row.id);
  }
  for (const group of [
    ...values(candidate.franchises),
    ...(submission.externalFranchises ?? []),
  ]) {
    const scoped = providerMappingKey(group.identity);
    const mapping = {
      provider: scoped.provider,
      providerFranchiseId: scoped.providerId,
    };
    const existing = await tx.franchiseProviderMapping.findUnique({
      where: { provider_providerFranchiseId: mapping },
      select: { franchiseId: true, franchise: { select: { type: true } } },
    });
    if (existing) {
      if (group.type && group.type !== existing.franchise.type)
        throw new EditorialDraftError("IMPORT_RELATION_CONFLICT");
      franchiseIds.add(existing.franchiseId);
      continue;
    }
    const sameName = await findCatalogueFranchiseByName(tx, group.name);
    if (sameName) throw new EditorialDraftError("IMPORT_RELATION_CONFLICT");
    franchiseIds.add(
      (
        await tx.franchise.create({
          data: {
            name: group.name,
            type: group.type ?? "FRANCHISE",
            mappings: { create: mapping },
          },
          select: { id: true },
        })
      ).id,
    );
  }
  // The import transaction already holds the catalogue taxonomy lock, serializing group creation.
  for (const row of submission.manualFranchises ?? []) {
    const group = await createManualCatalogueFranchise(tx, row);
    if (!group) throw new EditorialDraftError("FRANCHISE_NAME_EXISTS");
    franchiseIds.add(group.id);
  }
  if (franchiseIds.size) {
    const ids = [...franchiseIds];
    await tx.titleFranchise.createMany({
      data: ids.map((franchiseId) => ({ titleId, franchiseId })),
    });
    await touchFranchises(tx, ids);
  }
}

async function persistAvailability(
  tx: Tx,
  titleId: string,
  submission: ValidatedImportSubmission,
) {
  const rows: Prisma.TitleWatchProviderCreateManyInput[] = [];
  for (const entry of values(submission.candidate.watchProviders)) {
    const key = providerMappingKey(entry.identity);
    const matches = await tx.watchProvider.findMany({
      where: {
        provider: { equals: key.provider, mode: "insensitive" },
        providerId: { in: [entry.identity.id, key.providerId] },
      },
      select: { id: true, name: true },
    });
    if (matches.length > 1)
      throw new EditorialDraftError("IMPORT_RELATION_CONFLICT");
    const provider =
      matches[0] ??
      (await tx.watchProvider.create({
        data: { ...key, name: entry.name },
        select: { id: true, name: true },
      }));
    if (watchUrlError(provider.name, entry.watchUrl))
      throw new EditorialDraftError("IMPORT_RELATION_CONFLICT");
    rows.push({
      titleId,
      watchProviderId: provider.id,
      regionCode: entry.regionCode,
      accessType: entry.accessType,
      watchUrl: entry.watchUrl ?? null,
    });
  }
  for (const entry of submission.manualWatchProviders) {
    const provider = await tx.watchProvider.findUnique({
      where: { id: entry.watchProviderId },
    });
    if (
      !provider ||
      watchUrlError(provider.name, entry.watchUrl) ||
      values(submission.candidate.watchProviders).some(
        (row) =>
          watchProviderMatchesIdentity(provider, row.identity) &&
          row.regionCode === entry.regionCode &&
          row.accessType === entry.accessType,
      )
    )
      throw new EditorialDraftError("IMPORT_RELATION_CONFLICT");
    rows.push({ titleId, ...entry, watchUrl: entry.watchUrl ?? null });
  }
  if (rows.length) await tx.titleWatchProvider.createMany({ data: rows });
}

async function persistGame(
  tx: Tx,
  titleId: string,
  submission: ValidatedImportSubmission,
  document: EditorialDocument,
) {
  const { candidate, gameSupplement } = submission;
  if (!("game" in candidate)) return;
  for (const entry of values(candidate.game.platforms)) {
    const key = providerMappingKey(entry.identity);
    const mapping = await tx.platformProviderMapping.findUnique({
      where: { provider_providerId: key },
      select: { platformId: true },
    });
    const name = known(entry.name);
    if (!mapping && !name) continue;
    const base = normalizeTitleSlugName(name ?? "");
    const platformId =
      mapping?.platformId ??
      (
        await tx.platform.create({
          data: {
            name: name!,
            slug:
              (base ? base + "-" : "") +
              key.provider.toLowerCase() +
              "-" +
              entry.identity.id,
            providerMappings: { create: key },
          },
          select: { id: true },
        })
      ).id;
    // GamePlatform has room for one date. Prefer the earliest known platform launch.
    const releaseEvents = known(candidate.game.releaseEvents);
    const events = releaseEvents
      ? releaseEvents
          .filter(
            (event) =>
              event.platformIdentity &&
              providerIdentityKey(event.platformIdentity) ===
                providerIdentityKey(entry.identity),
          )
          .map((event) => {
            if (document.edits.changes.game?.platforms?.state !== "known")
              return event;
            const edit = entry.releases.find(
              (row) => row.providerRecordId === event.providerRecordId,
            );
            return edit ? { ...event, date: edit.date } : event;
          })
      : entry.releases;
    const first = events
      .flatMap((event) => {
        const year = originalReleaseYear(event.date);
        const value = known(event.date);
        if (year === null || !value) return [];
        const order =
          value.precision === "DAY"
            ? value.date
            : value.precision === "MONTH"
              ? String(year).padStart(4, "0") +
                "-" +
                String(value.month).padStart(2, "0")
              : value.precision === "QUARTER"
                ? String(year).padStart(4, "0") +
                  "-" +
                  String((value.quarter - 1) * 3 + 1).padStart(2, "0")
                : String(year).padStart(4, "0");
        return [{ event, order }];
      })
      .sort((a, b) => a.order.localeCompare(b.order))[0]?.event;
    const released = first ? release(first.date) : undefined;
    const statusLabel = first?.status?.trim().toLowerCase();
    const releaseStatuses = {
      released: "RELEASED",
      upcoming: "UPCOMING",
      delayed: "DELAYED",
      cancelled: "CANCELLED",
      canceled: "CANCELLED",
      "early access": "EARLY_ACCESS",
    } as const;
    const releaseStatus =
      statusLabel && Object.hasOwn(releaseStatuses, statusLabel)
        ? releaseStatuses[statusLabel as keyof typeof releaseStatuses]
        : null;
    await tx.gamePlatform.createMany({
      data: [
        {
          titleId,
          platformId,
          releaseDate: released?.day ?? null,
          releaseStatus,
          ...(released?.partial
            ? { partialReleaseDate: released.partial }
            : {}),
        },
      ],
      skipDuplicates: true,
    });
  }
  const completion = known(candidate.game.completionTime);
  if (completion)
    await tx.gameCompletionTime.create({
      data: {
        titleId,
        mainStoryMinutes: known(completion.mainStoryMinutes) ?? null,
        mainPlusExtraMinutes: known(completion.mainPlusExtraMinutes) ?? null,
        completionistMinutes: known(completion.completionistMinutes) ?? null,
        source: completion.provenance.identity.provider,
        sourceUpdatedAt: completion.provenance.sourceUpdatedAt
          ? new Date(completion.provenance.sourceUpdatedAt)
          : null,
      },
    });
  const requirements = editorialRequirements(document);
  if (requirements.length)
    await tx.gameSystemRequirement.createMany({
      data: requirements.map((row) => ({
        titleId,
        ...row,
        sourceUpdatedAt:
          row.source.startsWith("Steam Store · app ") &&
          gameSupplement?.provenance.sourceUpdatedAt
            ? new Date(gameSupplement.provenance.sourceUpdatedAt)
            : null,
      })),
    });

  const relations = values(candidate.game.relationships).filter(
    ({ type, sourceField }) =>
      !["DLC", "EDITION"].includes(type) &&
      ![
        "dlcs",
        "expanded_games",
        "ports",
        "bundles",
        "version_parent",
        "forks",
      ].includes(sourceField),
  );
  const identities = new Map<string, string>(
    candidate.title.mappings.map((mapping) => [
      providerIdentityKey(mapping.identity),
      titleId,
    ]),
  );
  if (gameSupplement)
    identities.set(providerIdentityKey(gameSupplement.identity), titleId);
  const otherKeys = new Map(
    relations
      .flatMap((row) => [row.sourceIdentity, row.targetIdentity])
      .map(
        (identity) =>
          [
            providerIdentityKey(identity),
            providerMappingKey(identity),
          ] as const,
      )
      .filter(([key]) => !identities.has(key)),
  );
  if (otherKeys.size) {
    const targets = await tx.titleProviderMapping.findMany({
      where: {
        OR: [...otherKeys.values()],
        title: {
          deletedAt: null,
          type: "GAME",
          game: { gameType: { notIn: ["DLC", "EDITION", "BUNDLE"] } },
        },
      },
      select: { provider: true, providerId: true, titleId: true },
    });
    for (const row of targets)
      if (row.titleId)
        identities.set(row.provider + ":" + row.providerId, row.titleId);
  }
  for (const row of relations) {
    const sourceTitleId = identities.get(
      providerIdentityKey(row.sourceIdentity),
    );
    const targetTitleId = identities.get(
      providerIdentityKey(row.targetIdentity),
    );
    if (
      !sourceTitleId ||
      !targetTitleId ||
      sourceTitleId === targetTitleId ||
      (sourceTitleId !== titleId && targetTitleId !== titleId)
    )
      continue;
    await tx.titleRelation.createMany({
      data: [{ sourceTitleId, targetTitleId, type: row.type }],
      skipDuplicates: true,
    });
  }
}

async function persistMedia(
  tx: Tx,
  titleId: string,
  submission: ValidatedImportSubmission,
  document: EditorialDocument,
  people: Map<string, string>,
) {
  const { candidate } = submission;
  const seasonIds = new Map<string, string>();
  for (const season of values(candidate.seasons)) {
    const { id } = await tx.season.create({
      data: {
        seriesTitleId: titleId,
        seasonNumber: season.seasonNumber,
        name: season.name,
        airDate: date(known(season.airDate)),
        episodeCount: known(season.episodeCount) ?? null,
        providerMappings: { create: providerMappingKey(season.identity) },
      },
      select: { id: true },
    });
    seasonIds.set(providerIdentityKey(season.identity), id);
  }
  const images = [
    ...values(candidate.title.media),
    ...values(candidate.seasons).flatMap((row) => values(row.media)),
    ...[...candidate.people]
      .sort((a, b) =>
        (people.get(providerIdentityKey(a.identity)) ?? "").localeCompare(
          people.get(providerIdentityKey(b.identity)) ?? "",
        ),
      )
      .flatMap((row) => values(row.media)),
  ];
  const choices = new Map(
    submission.selectedMedia.map((entry) => [entry.key, entry.purpose]),
  );
  const operationIds: string[] = [];
  for (const image of images) {
    const purpose = choices.get(mediaCandidateKey(image));
    if (!purpose) continue;
    if (!image.sourceUrl)
      throw new EditorialDraftError("IMPORT_RELATION_CONFLICT");
    const key = providerIdentityKey(image.owner.identity);
    const owner = {
      titleId: image.owner.kind === "TITLE" ? titleId : null,
      seasonId:
        image.owner.kind === "SEASON" ? (seasonIds.get(key) ?? null) : null,
      personId:
        image.owner.kind === "PERSON" ? (people.get(key) ?? null) : null,
    };
    if (!Object.values(owner).some(Boolean))
      throw new EditorialDraftError("IMPORT_RELATION_CONFLICT");
    const source = {
      purpose,
      provider: image.provenance.identity.provider,
      providerAssetId: image.providerAssetId,
      providerSourceUrl: image.sourceUrl,
    };
    const data = {
      ...owner,
      ...source,
      sourceType: image.sourceType,
      sourceWidth: image.width,
      sourceHeight: image.height,
      selectionReason: "Editorial selection",
    };
    const result = await reserveSelectedArtwork(tx, data);
    if (result?.outcome === "QUEUED") operationIds.push(result.operationId);
  }
  const videos = values(candidate.title.videos);
  if (videos.length)
    await tx.videoAsset.createMany({
      data: videos.map((video) => ({
        titleId,
        provider: video.providerVideoId
          ? video.provenance.identity.provider
          : null,
        providerVideoId: video.providerVideoId,
        platform: video.platform,
        externalKey: video.externalKey,
        type: known(video.type) ?? "OTHER",
        name: video.name,
        official: known(video.official) ?? null,
        languageCode: known(video.languageCode) ?? null,
        selected: true,
        isPrimary:
          document.edits.primaryVideoKey === videoCandidateKey(video) &&
          !editorialSeasonPromotion(document, videoCandidateKey(video)),
      })),
    });
  return operationIds;
}

export async function persistCanonicalRelationships(
  tx: Tx,
  titleId: string,
  submission: ValidatedImportSubmission,
  document: EditorialDocument,
  taxonomy: TaxonomySnapshot,
) {
  const { title } = submission.candidate;
  const mappings = new Map(
    title.mappings.map((mapping) => [
      providerIdentityKey(mapping.identity),
      mapping,
    ]),
  );
  if (submission.gameSupplement)
    mappings.set(
      providerIdentityKey(submission.gameSupplement.identity),
      submission.gameSupplement.provenance,
    );
  await claimCatalogueProviderIdentities(
    tx,
    { kind: "TITLE", id: titleId },
    [...mappings.values()].map((mapping) => ({
      identity: mapping.identity,
      sourceUrl: mapping.sourceUrl,
      fetchedAt: new Date(mapping.fetchedAt),
      sourceUpdatedAt: mapping.sourceUpdatedAt
        ? new Date(mapping.sourceUpdatedAt)
        : null,
      providerPopularity:
        providerIdentityKey(mapping.identity) ===
        providerIdentityKey(title.identity)
          ? (known(submission.candidate.providerPopularity) ?? null)
          : null,
    })),
  );
  const people = await persistPeople(
    tx,
    titleId,
    submission.candidate,
    document,
  );
  await persistGroups(tx, titleId, submission, taxonomy);
  await persistAvailability(tx, titleId, submission);
  await persistGame(tx, titleId, submission, document);
  return persistMedia(tx, titleId, submission, document, people);
}
