import { isDeepStrictEqual } from "node:util";
import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { Prisma, type PrismaClient } from "@townhawll/db/runtime-client";
import { normalizeName } from "@townhawll/integrations/normalization";
import { z } from "zod";
import {
  type CatalogueEdit,
  type CatalogueEntityKind,
  catalogueMutation,
  catalogueTitleId,
} from "./catalogue-edit-contracts.ts";
import {
  cancelDeletedTitleArtwork,
  completeTitlePoster,
  titlePosterReady,
  titlePosterSelect,
} from "./catalogue-media.ts";
import { catalogueArtworkUrl } from "./catalogue-library.ts";
import {
  publicCatalogueSlug,
  publicCatalogueVisibility,
  readCatalogueRelease as release,
} from "./public-catalogue.ts";
import { touchFranchises } from "./franchise-membership.ts";
import { lockTaxonomy } from "./taxonomy/repository.ts";
import { watchUrlError } from "./watch-availability.ts";
import { isSeasonPromotion } from "@townhawll/integrations/selection";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import {
  EditorialDraftError,
  readSavedEditorialDocument,
} from "./editorial/contracts.ts";
import {
  acceptedPersonBiography,
  editorialPersonPortrait,
  materializeEditorial,
  values,
} from "./editorial/document.ts";
import { resolveCataloguePerson } from "./editorial/canonical-data.ts";
import {
  createManualCatalogueFranchise,
  searchCatalogueFranchises,
} from "./editorial/franchise-discovery.ts";
import {
  findUnifiedPublishGameChildren,
  publishUnifiedGameChildren,
} from "./game-child-admin.ts";
import { GameChildError } from "./game-child-persistence.ts";

type Tx = Prisma.TransactionClient;
type Release = NonNullable<NonNullable<CatalogueEdit["details"]>["release"]>;
type Mutation = z.infer<typeof catalogueMutation>;
type Blocker =
  | "REVIEW_REQUIRED"
  | "TITLE_REQUIRED"
  | "OVERVIEW_REQUIRED"
  | "RELEASE_REQUIRED"
  | "INVALID_SERIES_DATES"
  | "POSTER_REQUIRED"
  | "METADATA_REQUIRED"
  | "CLASSIFICATION_INVALID";

export class CatalogueEditError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "STALE"
      | "INVALID_EDIT"
      | "NOT_READY"
      | "INVALID_TRANSITION",
    message: string,
    readonly blockers?: readonly Blocker[],
    readonly fieldPath?: readonly (string | number)[],
  ) {
    super(message);
  }
}

function invalid(message: string): never {
  throw new CatalogueEditError("INVALID_EDIT", message);
}

function defined<T extends object>(input: T) {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}

function day(value: Date | null | undefined) {
  return value?.toISOString().slice(0, 10) ?? null;
}

function releaseColumns(value: Release | null) {
  return {
    releaseDate: value?.precision === "DAY" ? new Date(value.date) : null,
    partialReleaseDate:
      value && value.precision !== "DAY" ? value : Prisma.DbNull,
  };
}

const details = {
  id: true,
  slug: true,
  type: true,
  title: true,
  originalTitle: true,
  overview: true,
  primaryReleaseDate: true,
  partialReleaseDate: true,
  isAnime: true,
  ageRatingSource: true,
  normalizedAgeRating: true,
  effectiveCertification: true,
  effectiveCertificationCountry: true,
  effectiveCertificationSystem: true,
  publicationStatus: true,
  reviewStatus: true,
  deletedAt: true,
  updatedAt: true,
  media: {
    where: { purpose: "POSTER", visibility: "PUBLIC" },
    select: {
      ...titlePosterSelect,
      versions: {
        where: {
          selectionRevision: { not: null },
          activatedAt: null,
          deletedAt: null,
        },
        take: 1,
        select: {
          status: true,
          dispatchAfter: true,
          claimExpiresAt: true,
          failureMessage: true,
          updatedAt: true,
        },
      },
    },
    take: 1,
  },
  movie: { omit: { titleId: true } },
  series: { omit: { titleId: true } },
  game: { omit: { titleId: true } },
  aliases: {
    select: { id: true, name: true, languageCode: true },
    orderBy: { name: "asc" },
  },
  genres: { select: { genreId: true, genre: { select: { name: true } } } },
  keywords: {
    select: { keywordId: true, keyword: { select: { name: true } } },
  },
  credits: {
    select: {
      id: true,
      personId: true,
      person: {
        select: {
          name: true,
          biography: true,
          updatedAt: true,
          mappings: {
            where: { provider: "TMDB" },
            select: { providerPersonId: true },
          },
          media: {
            where: { purpose: "PERSON_IMAGE", visibility: "PUBLIC" },
            select: { currentVersion: titlePosterSelect.currentVersion },
            take: 1,
          },
        },
      },
      type: true,
      characterName: true,
      job: true,
      department: true,
      displayOrder: true,
      featuredOrder: true,
    },
    orderBy: [{ type: "asc" }, { displayOrder: "asc" }, { id: "asc" }],
  },
  companies: {
    select: {
      companyId: true,
      company: { select: { name: true } },
      role: true,
    },
  },
  franchises: {
    select: {
      franchiseId: true,
      franchise: { select: { name: true, type: true } },
    },
  },
  outgoingRelations: {
    select: {
      targetTitleId: true,
      target: { select: { title: true } },
      type: true,
    },
  },
  incomingRelations: {
    where: { source: { deletedAt: null } },
    select: {
      id: true,
      type: true,
      source: { select: { id: true, title: true } },
    },
    orderBy: [{ source: { title: "asc" } }, { id: "asc" }],
  },
  seasons: {
    select: {
      id: true,
      seasonNumber: true,
      name: true,
      airDate: true,
      episodeCount: true,
    },
    orderBy: { seasonNumber: "asc" },
  },
  gamePlatforms: {
    select: {
      platformId: true,
      platform: { select: { name: true } },
      releaseDate: true,
      partialReleaseDate: true,
      releaseStatus: true,
    },
  },
  completionTime: {
    select: {
      mainStoryMinutes: true,
      mainPlusExtraMinutes: true,
      completionistMinutes: true,
    },
  },
  requirements: {
    select: {
      platform: true,
      tier: true,
      os: true,
      cpu: true,
      gpu: true,
      ramMb: true,
      storageMb: true,
      directX: true,
      additionalNotes: true,
    },
  },
  watchProviders: {
    select: {
      id: true,
      watchProviderId: true,
      watchProvider: { select: { name: true } },
      regionCode: true,
      accessType: true,
      watchUrl: true,
    },
  },
  videos: {
    select: {
      id: true,
      platform: true,
      externalKey: true,
      type: true,
      name: true,
      official: true,
      languageCode: true,
      selected: true,
      isPrimary: true,
    },
  },
} satisfies Prisma.TitleSelect;

type RecordView = Prisma.TitleGetPayload<{ select: typeof details }>;

async function publicationBlockers(tx: Tx, row: RecordView) {
  const blockers: Blocker[] = [];
  if (row.reviewStatus !== "APPROVED") blockers.push("REVIEW_REQUIRED");
  if (!row.title.trim()) blockers.push("TITLE_REQUIRED");
  if (!row.overview?.trim()) blockers.push("OVERVIEW_REQUIRED");
  if (!release(row.primaryReleaseDate, row.partialReleaseDate))
    blockers.push("RELEASE_REQUIRED");
  if (invalidSeriesDates(row)) blockers.push("INVALID_SERIES_DATES");
  if (!row[row.type.toLowerCase() as "movie" | "series" | "game"])
    blockers.push("METADATA_REQUIRED");
  if (!(await titlePosterReady(tx, row.id))) blockers.push("POSTER_REQUIRED");
  if (!(await validClassification(tx, row, row.isAnime)))
    blockers.push("CLASSIFICATION_INVALID");
  return blockers;
}

function invalidSeriesDates(row: RecordView) {
  return (
    row.type === "SERIES" &&
    row.primaryReleaseDate &&
    row.series?.lastAirDate &&
    row.series.lastAirDate < row.primaryReleaseDate
  );
}

async function validClassification(tx: Tx, row: RecordView, isAnime: boolean) {
  const genres = await tx.genre.findMany({
    where: { titles: { some: { titleId: row.id } } },
    select: { requiresAnimeEvidence: true, mediaTypes: true },
  });
  const keywords = await tx.keyword.findMany({
    where: { titles: { some: { titleId: row.id } } },
    select: { requiresAnimeEvidence: true, mediaTypes: true },
  });
  return [...genres, ...keywords].every(
    (item) =>
      (!item.requiresAnimeEvidence || isAnime) &&
      (!item.mediaTypes.length || item.mediaTypes.includes(row.type)),
  );
}

async function portraitPreviews(
  tx: Tx,
  titleId: string,
  credits: RecordView["credits"],
) {
  if (
    !credits.some(
      ({ person }) =>
        person.mappings.length && !person.media[0]?.currentVersion?.activatedAt,
    )
  )
    return new Map<string, string | null>();
  const source = await tx.editorialImportDraft.findUnique({
    where: { importedTitleId: titleId },
    select: { data: true },
  });
  if (!source) return new Map<string, string | null>();
  try {
    const document = readSavedEditorialDocument(source.data);
    return new Map(
      materializeEditorial(document).people.flatMap((person) => {
        if (person.identity.provider !== "TMDB") return [];
        const portrait = editorialPersonPortrait(
          person,
          document.edits.selectedMedia,
        );
        return portrait
          ? [[person.identity.id, providerPreviewImageUrl(portrait)]]
          : [];
      }),
    );
  } catch (error) {
    if (error instanceof EditorialDraftError && error.code === "UNAVAILABLE")
      return new Map<string, string | null>();
    throw error;
  }
}

async function view(tx: Tx, row: RecordView, blockers: Blocker[]) {
  const {
    id,
    type,
    slug,
    title,
    originalTitle,
    overview,
    isAnime,
    updatedAt,
    primaryReleaseDate,
    partialReleaseDate,
    publicationStatus,
    reviewStatus,
    movie,
    series,
    game,
    normalizedAgeRating,
    effectiveCertification,
    effectiveCertificationCountry,
    effectiveCertificationSystem,
    ageRatingSource,
  } = row;
  const poster = row.media[0];
  const previews = await portraitPreviews(tx, id, row.credits);
  const selected = poster?.versions[0];
  const posterKey = completeTitlePoster(id, poster)
    ? poster?.currentVersion?.variants.find(({ type }) => type === "CARD")
        ?.objectKey
    : undefined;
  return {
    id,
    type,
    slug,
    publicationStatus,
    reviewStatus,
    ageRatingSource,
    blockers,
    posterUrl: posterKey ? catalogueArtworkUrl(posterKey) : null,
    posterPending:
      !!selected &&
      (Boolean(selected.dispatchAfter) ||
        (!selected.failureMessage &&
          (selected.status === "PROCESSING"
            ? !!selected.claimExpiresAt && selected.claimExpiresAt > new Date()
            : (selected.status === "PENDING" || selected.status === "READY") &&
              Date.now() - selected.updatedAt.getTime() < 15 * 60_000))),
    revision: updatedAt.toISOString(),
    details: {
      title,
      originalTitle,
      overview,
      isAnime,
      release: release(primaryReleaseDate, partialReleaseDate),
    },
    rating: {
      normalizedAgeRating,
      effectiveCertification,
      effectiveCertificationCountry,
      effectiveCertificationSystem,
    },
    movie,
    series: series && { ...series, lastAirDate: day(series.lastAirDate) },
    game,
    aliases: row.aliases,
    genres: row.genres.map(({ genreId, genre }) => ({
      id: genreId,
      name: genre.name,
    })),
    keywords: row.keywords.map(({ keywordId, keyword }) => ({
      id: keywordId,
      name: keyword.name,
    })),
    credits: row.credits.map(({ person, ...credit }) => ({
      ...credit,
      personName: person.name,
    })),
    people: [
      ...new Map(
        row.credits.map(({ personId, person }) => {
          const image = person.media[0]?.currentVersion;
          const key =
            image?.status === "READY" &&
            image.activatedAt &&
            !image.failureStage &&
            !image.deletedAt
              ? image.variants.find(({ type }) => type === "OPTIMIZED")
                  ?.objectKey
              : undefined;
          return [
            personId,
            {
              id: personId,
              name: person.name,
              biography: person.biography,
              revision: person.updatedAt.toISOString(),
              portraitUrl:
                catalogueArtworkUrl(key) ??
                person.mappings
                  .map(({ providerPersonId }) => previews.get(providerPersonId))
                  .find((url) => Boolean(url)) ??
                null,
            },
          ];
        }),
      ).values(),
    ],
    companies: row.companies.map(({ company, ...item }) => ({
      ...item,
      companyName: company.name,
    })),
    franchises: row.franchises.map(({ franchiseId, franchise }) => ({
      id: franchiseId,
      name: franchise.name,
      type: franchise.type,
    })),
    relations: row.outgoingRelations.map(({ target, ...item }) => ({
      ...item,
      targetTitleName: target.title,
    })),
    incomingRelations: row.incomingRelations,
    seasons: row.seasons.map((item) => ({
      ...item,
      airDate: day(item.airDate),
    })),
    platforms: row.gamePlatforms.map(
      ({ platform, releaseDate, partialReleaseDate, ...item }) => ({
        ...item,
        platformName: platform.name,
        release: release(releaseDate, partialReleaseDate),
      }),
    ),
    completion: row.completionTime ?? {
      mainStoryMinutes: null,
      mainPlusExtraMinutes: null,
      completionistMinutes: null,
    },
    requirements: row.requirements,
    availability: row.watchProviders.map(({ watchProvider, ...item }) => ({
      ...item,
      watchProviderName: watchProvider.name,
    })),
    videos: row.videos,
    unifiedPublishCandidates:
      type === "GAME"
        ? await findUnifiedPublishGameChildren(
            tx,
            id,
            reviewStatus,
            publicationStatus,
          )
        : [],
  };
}

async function loadTitle(tx: Tx, id: string, includeDeleted = false) {
  const row = await tx.title.findFirst({
    where: { id, ...(!includeDeleted && { deletedAt: null }) },
    select: details,
  });
  if (!row)
    throw new CatalogueEditError("NOT_FOUND", "This title is unavailable.");
  return row;
}

export async function readCatalogueEditor(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_READ);
  return db.$transaction(
    async (tx) => {
      const row = await loadTitle(tx, catalogueTitleId.parse(titleId));
      return view(tx, row, await publicationBlockers(tx, row));
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export type CatalogueEditor = Awaited<ReturnType<typeof readCatalogueEditor>>;

function distinct<T>(items: readonly T[], key: (item: T) => string) {
  const keys = new Set(items.map(key));
  if (keys.size !== items.length)
    invalid("Remove duplicate entries before saving.");
  return keys;
}

function rejectNewDuplicates<T>(
  current: readonly T[],
  next: readonly T[],
  key: (item: T) => string,
  message: string,
) {
  const previous = new Map<string, number>();
  for (const item of current) {
    const value = key(item);
    previous.set(value, (previous.get(value) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  for (const item of next) {
    const value = key(item);
    const count = (seen.get(value) ?? 0) + 1;
    if (count > (previous.get(value) ?? 1)) invalid(message);
    seen.set(value, count);
  }
}

async function syncRows<T, U>(
  current: readonly U[],
  next: readonly T[] | undefined,
  currentKey: (row: U) => string,
  nextKey: (row: T) => string | undefined,
  remove: (keys: string[]) => Promise<unknown>,
  save: (row: T, prior?: U) => Promise<unknown>,
  idsMustExist = false,
) {
  if (!next) return false;
  const submitted = next
    .map(nextKey)
    .filter((key): key is string => key !== undefined);
  const keys = distinct(submitted, (key) => key);
  const entries = new Map(current.map((row) => [currentKey(row), row]));
  if (idsMustExist && submitted.some((key) => !entries.has(key)))
    invalid("An edited entry no longer belongs to this title.");
  const removed = [...entries.keys()].filter((key) => !keys.has(key));
  if (removed.length) await remove(removed);
  let changed = removed.length > 0;
  for (const row of next) {
    const prior = entries.get(nextKey(row) ?? "");
    if (
      prior &&
      Object.entries(row as object).every(([key, value]) =>
        isDeepStrictEqual(value, (prior as Record<string, unknown>)[key]),
      )
    )
      continue;
    await save(row, prior);
    changed = true;
  }
  return changed;
}

async function applyClassifications(
  tx: Tx,
  row: RecordView,
  edit: CatalogueEdit,
  isAnime: boolean,
) {
  const { id: titleId, type } = row;
  const changed: string[] = [];
  if (edit.genres) {
    const keys = distinct(edit.genres, (key) => key);
    const added = [...keys].filter(
      (key) => !row.genres.some(({ genreId }) => genreId === key),
    );
    const removed = row.genres
      .filter(({ genreId }) => !keys.has(genreId))
      .map(({ genreId }) => genreId);
    if (
      added.length !==
      (await tx.genre.count({
        where: {
          id: { in: added },
          status: "ACTIVE",
          mediaTypes: { has: type },
          ...(!isAnime && { requiresAnimeEvidence: false }),
        },
      }))
    )
      invalid("A genre is unavailable for this title.");
    if (removed.length)
      await tx.titleGenre.deleteMany({
        where: { titleId, genreId: { in: removed } },
      });
    if (added.length)
      await tx.titleGenre.createMany({
        data: added.map((genreId) => ({ titleId, genreId })),
      });
    if (added.length || removed.length) changed.push("genres");
  }
  if (edit.keywords) {
    const keys = distinct(edit.keywords, (key) => key);
    const added = [...keys].filter(
      (key) => !row.keywords.some(({ keywordId }) => keywordId === key),
    );
    const removed = row.keywords
      .filter(({ keywordId }) => !keys.has(keywordId))
      .map(({ keywordId }) => keywordId);
    if (
      added.length !==
      (await tx.keyword.count({
        where: {
          id: { in: added },
          status: "ACTIVE",
          mediaTypes: { has: type },
          ...(!isAnime && { requiresAnimeEvidence: false }),
        },
      }))
    )
      invalid("A keyword is unavailable for this title.");
    if (removed.length)
      await tx.titleKeyword.deleteMany({
        where: { titleId, keywordId: { in: removed } },
      });
    if (added.length)
      await tx.titleKeyword.createMany({
        data: added.map((keywordId) => ({ titleId, keywordId })),
      });
    if (added.length || removed.length) changed.push("keywords");
  }
  return changed;
}

async function importedContributors(tx: Tx, titleId: string) {
  const draft = await tx.editorialImportDraft.findUnique({
    where: { importedTitleId: titleId },
    select: { data: true },
  });
  if (!draft) return [];
  try {
    const document = readSavedEditorialDocument(draft.data);
    const candidate = materializeEditorial(document);
    const credited = new Set(
      values(candidate.credits).map(({ personIdentity }) =>
        providerIdentityKey(personIdentity),
      ),
    );
    return candidate.people.flatMap((person, index) =>
      credited.has(providerIdentityKey(person.identity)) && person.name.trim()
        ? [{ id: `imported:${index}`, person, document }]
        : [],
    );
  } catch (error) {
    if (error instanceof EditorialDraftError && error.code === "UNAVAILABLE")
      return [];
    throw error;
  }
}

async function resolveEditedCredits(
  tx: Tx,
  titleId: string,
  credits: CatalogueEdit["credits"],
) {
  if (!credits?.some(({ personId }) => personId.startsWith("imported:")))
    return credits;
  const candidates = new Map(
    (await importedContributors(tx, titleId)).map((entry) => [entry.id, entry]),
  );
  const resolved = new Map<string, string>();
  const rows = [];
  for (const credit of credits) {
    if (!credit.personId.startsWith("imported:")) {
      rows.push(credit);
      continue;
    }
    const entry = candidates.get(credit.personId);
    if (!entry)
      invalid("The contributor is unavailable in this title’s import.");
    let personId = resolved.get(credit.personId);
    if (!personId) {
      personId = await resolveCataloguePerson(tx, {
        ...entry.person,
        biography: acceptedPersonBiography(entry.document, entry.person),
      });
      resolved.set(credit.personId, personId);
    }
    rows.push({ ...credit, personId });
  }
  return rows;
}

async function applyRelations(tx: Tx, row: RecordView, edit: CatalogueEdit) {
  const titleId = row.id;
  const changed: string[] = [];
  const credits = await resolveEditedCredits(tx, titleId, edit.credits);
  if (credits) {
    const creditType = (type: string) => (type === "CAST" ? "CAST" : "CREW");
    const existingFeatured = row.credits.filter(
      (credit) => credit.featuredOrder !== null,
    );
    const nextFeatured = credits.filter(
      (credit) => credit.featuredOrder !== null,
    );
    rejectNewDuplicates(
      row.credits,
      credits,
      (credit) =>
        JSON.stringify([
          credit.personId,
          credit.type,
          credit.characterName,
          credit.job,
          credit.department,
        ]),
      "A credit appears more than once.",
    );
    rejectNewDuplicates(
      existingFeatured,
      nextFeatured,
      (credit) => JSON.stringify([creditType(credit.type), credit.personId]),
      "A person can only be featured once per cast or crew group.",
    );
    rejectNewDuplicates(
      existingFeatured,
      nextFeatured,
      (credit) =>
        JSON.stringify([creditType(credit.type), credit.featuredOrder]),
      "Featured orders must be unique within each cast or crew group.",
    );
  }
  if (
    await syncRows(
      row.credits,
      credits,
      (item) => item.id,
      (item) => item.id,
      (ids) => tx.credit.deleteMany({ where: { titleId, id: { in: ids } } }),
      ({ id, ...data }) =>
        id
          ? tx.credit.update({ where: { id, titleId }, data })
          : tx.credit.create({ data: { titleId, ...data } }),
      true,
    )
  )
    changed.push("credits");
  const companyKey = (item: { companyId: string; role: string }) =>
    `${item.companyId}:${item.role}`;
  if (
    await syncRows(
      row.companies,
      edit.companies,
      companyKey,
      companyKey,
      (keys) =>
        tx.titleCompany.deleteMany({
          where: {
            titleId,
            OR: row.companies
              .filter((item) => keys.includes(companyKey(item)))
              .map(({ companyId, role }) => ({ companyId, role })),
          },
        }),
      (data) => tx.titleCompany.create({ data: { titleId, ...data } }),
    )
  )
    changed.push("companies");
  if (edit.franchises || edit.manualFranchises?.length) {
    const old = new Set(row.franchises.map(({ franchiseId }) => franchiseId));
    const keys = edit.franchises
      ? distinct(edit.franchises, (key) => key)
      : new Set(old);
    for (const franchise of edit.manualFranchises ?? []) {
      const created = await createManualCatalogueFranchise(tx, franchise);
      if (!created)
        invalid(
          "This franchise name is already in use. Search for it and select the existing record instead.",
        );
      keys.add(created.id);
    }
    const added = [...keys].filter((key) => !old.has(key));
    const removed = [...old].filter((key) => !keys.has(key));
    if (removed.length)
      await tx.titleFranchise.deleteMany({
        where: { titleId, franchiseId: { in: removed } },
      });
    if (
      added.length &&
      (await tx.franchise.count({
        where: { id: { in: added }, archivedAt: null },
      })) !== added.length
    )
      invalid("One or more selected franchises are unavailable.");
    if (added.length)
      await tx.titleFranchise.createMany({
        data: added.map((franchiseId) => ({ titleId, franchiseId })),
      });
    if (added.length || removed.length) {
      await touchFranchises(tx, [...added, ...removed]);
      changed.push("franchises");
    }
  }
  if (edit.relations?.some((item) => item.targetTitleId === titleId))
    invalid("A title cannot relate to itself.");
  const relationKey = (item: { targetTitleId: string; type: string }) =>
    `${item.targetTitleId}:${item.type}`;
  if (
    await syncRows(
      row.outgoingRelations,
      edit.relations,
      relationKey,
      relationKey,
      (keys) =>
        tx.titleRelation.deleteMany({
          where: {
            sourceTitleId: titleId,
            OR: row.outgoingRelations
              .filter((item) => keys.includes(relationKey(item)))
              .map(({ targetTitleId, type }) => ({ targetTitleId, type })),
          },
        }),
      async (data) => {
        if (["DLC", "EDITION"].includes(data.type))
          invalid("Use game content management to add DLC or editions.");
        if (
          !(await tx.title.count({
            where: { id: data.targetTitleId, deletedAt: null },
          }))
        )
          invalid("The related title is unavailable.");
        return tx.titleRelation.create({
          data: { sourceTitleId: titleId, ...data },
        });
      },
    )
  )
    changed.push("relations");
  return changed;
}

async function applyReleases(tx: Tx, row: RecordView, edit: CatalogueEdit) {
  const titleId = row.id;
  const changed: string[] = [];
  if (edit.seasons && row.type !== "SERIES")
    invalid("Only series can have seasons.");
  if (
    (edit.platforms || edit.requirements || edit.completion) &&
    row.type !== "GAME"
  )
    invalid("This section applies to games.");
  if (edit.seasons) distinct(edit.seasons, (item) => String(item.seasonNumber));
  if (
    await syncRows(
      row.seasons.map((item) => ({ ...item, airDate: day(item.airDate) })),
      edit.seasons,
      (item) => item.id,
      (item) => item.id,
      async (ids) => {
        if (await tx.mediaAsset.count({ where: { seasonId: { in: ids } } }))
          invalid("A season with managed artwork cannot be removed.");
        if (
          await tx.season.count({
            where: {
              seriesTitleId: titleId,
              id: { in: ids },
              OR: [
                { ratings: { some: {} } },
                { reviews: { some: {} } },
                { watches: { some: {} } },
              ],
            },
          })
        )
          invalid("A season with community activity cannot be removed.");
        return tx.season.deleteMany({
          where: { seriesTitleId: titleId, id: { in: ids } },
        });
      },
      ({ id, airDate, ...value }) => {
        const data = { ...value, airDate: airDate ? new Date(airDate) : null };
        return id
          ? tx.season.update({ where: { id, seriesTitleId: titleId }, data })
          : tx.season.create({ data: { ...data, seriesTitleId: titleId } });
      },
      true,
    )
  )
    changed.push("seasons");
  if (
    await syncRows(
      row.gamePlatforms.map((item) => ({
        ...item,
        release: release(item.releaseDate, item.partialReleaseDate),
      })),
      edit.platforms,
      (item) => item.platformId,
      (item) => item.platformId,
      (ids) =>
        tx.gamePlatform.deleteMany({
          where: { titleId, platformId: { in: ids } },
        }),
      ({ platformId, release, releaseStatus }) => {
        const data = { ...releaseColumns(release), releaseStatus };
        return tx.gamePlatform.upsert({
          where: { titleId_platformId: { titleId, platformId } },
          create: { ...data, titleId, platformId },
          update: data,
        });
      },
    )
  )
    changed.push("platforms");
  if (
    edit.completion &&
    !isDeepStrictEqual(edit.completion, row.completionTime)
  ) {
    await tx.gameCompletionTime.upsert({
      where: { titleId },
      create: { titleId, ...edit.completion, source: "EDITORIAL" },
      update: {
        ...edit.completion,
        source: "EDITORIAL",
        sourceUpdatedAt: null,
      },
    });
    changed.push("completion");
  }
  const requirementKey = (item: { platform: string; tier: string }) =>
    `${item.platform}:${item.tier}`;
  if (
    await syncRows(
      row.requirements,
      edit.requirements,
      requirementKey,
      requirementKey,
      (keys) =>
        tx.gameSystemRequirement.deleteMany({
          where: {
            titleId,
            OR: row.requirements
              .filter((item) => keys.includes(requirementKey(item)))
              .map(({ platform, tier }) => ({ platform, tier })),
          },
        }),
      (data) =>
        tx.gameSystemRequirement.upsert({
          where: {
            titleId_platform_tier: {
              titleId,
              platform: data.platform,
              tier: data.tier,
            },
          },
          create: { ...data, titleId, source: "EDITORIAL" },
          update: { ...data, source: "EDITORIAL", sourceUpdatedAt: null },
        }),
    )
  )
    changed.push("requirements");
  return changed;
}

async function applyOtherRows(tx: Tx, row: RecordView, edit: CatalogueEdit) {
  const titleId = row.id;
  const changed: string[] = [];
  if (edit.aliases) distinct(edit.aliases, (item) => normalizeName(item.name));
  if (
    await syncRows(
      row.aliases,
      edit.aliases,
      (item) => item.id,
      (item) => item.id,
      (ids) =>
        tx.titleAlias.deleteMany({ where: { titleId, id: { in: ids } } }),
      ({ id, ...value }) => {
        const data = { ...value, normalizedKey: normalizeName(value.name) };
        if (!data.normalizedKey) invalid("Enter a valid alternate title.");
        return id
          ? tx.titleAlias.update({ where: { id, titleId }, data })
          : tx.titleAlias.create({ data: { ...data, titleId } });
      },
      true,
    )
  )
    changed.push("aliases");
  if (edit.availability?.length && row.type === "GAME")
    invalid("Watch availability only applies to movies and series.");
  if (edit.availability)
    distinct(
      edit.availability,
      (item) => `${item.watchProviderId}:${item.regionCode}:${item.accessType}`,
    );
  if (
    await syncRows(
      row.watchProviders,
      edit.availability,
      (item) => item.id,
      (item) => item.id,
      (ids) =>
        tx.titleWatchProvider.deleteMany({
          where: { titleId, id: { in: ids } },
        }),
      async ({ id, ...data }) => {
        const provider = await tx.watchProvider.findUnique({
          where: { id: data.watchProviderId },
          select: { name: true },
        });
        if (!provider) invalid("This watch provider is unavailable.");
        const error = watchUrlError(provider.name, data.watchUrl);
        if (error) invalid(error);
        return id
          ? tx.titleWatchProvider.update({ where: { id, titleId }, data })
          : tx.titleWatchProvider.create({ data: { titleId, ...data } });
      },
      true,
    )
  )
    changed.push("availability");
  if (edit.videos) {
    distinct(edit.videos, (item) => `${item.platform}:${item.externalKey}`);
    if (
      edit.videos.filter((item) => item.isPrimary).length > 1 ||
      edit.videos.some((item) => item.isPrimary && !item.selected)
    )
      invalid("Select no more than one primary video. It must be included.");
    if (
      row.type !== "GAME" &&
      edit.videos.some((item) => item.selected && item.type === "GAMEPLAY")
    )
      invalid("Gameplay videos can only be selected for games.");
    if (
      row.type === "SERIES" &&
      edit.videos.some(
        (item) => item.isPrimary && item.name && isSeasonPromotion(item.name),
      )
    )
      invalid("Use a series-wide video as the primary video.");
    const prior = row.videos.find((item) => item.isPrimary);
    const next = edit.videos.find((item) => item.isPrimary);
    if (prior && prior.id !== next?.id)
      await tx.videoAsset.update({
        where: { id: prior.id, titleId },
        data: { isPrimary: false },
      });
  }
  if (
    await syncRows(
      row.videos,
      edit.videos,
      (item) => item.id,
      (item) => item.id,
      (ids) =>
        tx.videoAsset.deleteMany({ where: { titleId, id: { in: ids } } }),
      ({ id, ...data }, prior) =>
        id
          ? tx.videoAsset.update({
              where: { id, titleId },
              data: {
                ...data,
                ...(prior &&
                  (prior.platform !== data.platform ||
                    prior.externalKey !== data.externalKey) && {
                    provider: null,
                    providerVideoId: null,
                  }),
              },
            })
          : tx.videoAsset.create({ data: { titleId, ...data } }),
      true,
    )
  )
    changed.push("videos");
  return changed;
}

async function saveTitle(tx: Tx, row: RecordView, edit: CatalogueEdit) {
  const id = row.id;
  const changed: string[] = [];
  const data: Prisma.TitleUpdateInput = {};
  const { release: updatedRelease, ...values } = edit.details ?? {};
  for (const key of [
    "title",
    "originalTitle",
    "overview",
    "isAnime",
  ] as const) {
    const value = values[key];
    if (value !== undefined && value !== row[key])
      Object.assign(data, { [key]: value });
  }
  if (
    updatedRelease !== undefined &&
    !isDeepStrictEqual(
      updatedRelease,
      release(row.primaryReleaseDate, row.partialReleaseDate),
    )
  ) {
    const { releaseDate, partialReleaseDate } = releaseColumns(updatedRelease);
    Object.assign(data, {
      primaryReleaseDate: releaseDate,
      partialReleaseDate,
    });
  }
  if (Object.keys(data).length) changed.push("details");
  if (edit.rating) {
    const {
      normalizedAgeRating,
      effectiveCertification,
      effectiveCertificationSystem,
      effectiveCertificationCountry,
    } = edit.rating;
    const rating = {
      normalizedAgeRating,
      effectiveCertification,
      effectiveCertificationSystem: effectiveCertification
        ? effectiveCertificationSystem
        : null,
      effectiveCertificationCountry: effectiveCertification
        ? effectiveCertificationCountry
        : null,
    };
    if (
      Object.entries(rating).some(
        ([key, value]) => row[key as keyof RecordView] !== value,
      )
    ) {
      Object.assign(data, rating, { ageRatingSource: "MANUAL" });
      changed.push("rating");
    }
  }
  if (
    (edit.movie && row.type !== "MOVIE") ||
    (edit.series && row.type !== "SERIES") ||
    (edit.game && row.type !== "GAME")
  )
    invalid("The metadata type does not match the title.");
  const hasChanges = (existing: object | null, patch: object) =>
    Object.entries(patch).some(
      ([key, value]) =>
        !isDeepStrictEqual(
          value,
          (existing as Record<string, unknown> | null)?.[key],
        ),
    );
  if (edit.movie && hasChanges(row.movie, edit.movie)) {
    const patch = defined(edit.movie);
    await tx.movieMetadata.upsert({
      where: { titleId: id },
      create: { titleId: id, ...patch },
      update: patch,
    });
    changed.push("movie");
  }
  if (
    edit.series &&
    hasChanges(
      row.series && { ...row.series, lastAirDate: day(row.series.lastAirDate) },
      edit.series,
    )
  ) {
    const { lastAirDate, ...rest } = edit.series;
    const patch = {
      ...defined(rest),
      ...(lastAirDate !== undefined && {
        lastAirDate: lastAirDate ? new Date(lastAirDate) : null,
      }),
    };
    await tx.seriesMetadata.upsert({
      where: { titleId: id },
      create: { titleId: id, ...patch },
      update: patch,
    });
    changed.push("series");
  }
  if (edit.game && hasChanges(row.game, edit.game)) {
    const patch = defined(edit.game);
    await tx.gameMetadata.upsert({
      where: { titleId: id },
      create: { titleId: id, ...patch },
      update: patch,
    });
    changed.push("game");
  }
  const isAnime = values.isAnime ?? row.isAnime;
  changed.push(...(await applyClassifications(tx, row, edit, isAnime)));
  if (
    (row.isAnime !== isAnime || edit.genres || edit.keywords) &&
    !(await validClassification(tx, row, isAnime))
  )
    invalid(
      "Remove incompatible genres or keywords before applying this classification.",
    );
  changed.push(
    ...(await applyRelations(tx, row, edit)),
    ...(await applyReleases(tx, row, edit)),
    ...(await applyOtherRows(tx, row, edit)),
  );
  return { changed, data };
}

export async function mutateCatalogueTitle(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  input: unknown,
  requestId: string,
) {
  const mutation: Mutation = catalogueMutation.parse(input);
  if (mutation.action === "save" && mutation.changes.personBiographies?.length)
    requirePermission(staff.roles, PERMISSION.CONTENT_OVERRIDE);
  const deletionAction =
    mutation.action === "delete" || mutation.action === "restore";
  requirePermission(
    staff.roles,
    deletionAction
      ? PERMISSION.CONTENT_DELETE
      : mutation.action === "save"
        ? PERMISSION.CONTENT_UPDATE
        : mutation.action === "approve"
          ? PERMISSION.EDITORIAL_MANAGE
          : PERMISSION.CONTENT_PUBLISH,
  );
  const id = catalogueTitleId.parse(titleId);
  try {
    return await db.$transaction(async (tx) => {
      if (
        mutation.action === "publish" ||
        mutation.action === "approve" ||
        (mutation.action === "save" &&
          (mutation.changes.genres ||
            mutation.changes.keywords ||
            mutation.changes.franchises ||
            mutation.changes.manualFranchises?.length ||
            mutation.changes.details?.isAnime !== undefined))
      )
        await lockTaxonomy(tx);
      await tx.$queryRaw`SELECT id FROM titles WHERE id = ${id} FOR UPDATE`;
      const row = await loadTitle(tx, id, deletionAction);
      if (mutation.revision !== row.updatedAt.toISOString())
        throw new CatalogueEditError(
          "STALE",
          "This title changed while you were editing. Reload to see the latest version.",
        );
      const nextTimestamp = new Date(
        Math.max(Date.now(), row.updatedAt.getTime() + 1),
      );
      const audit = {
        actorId: staff.userId,
        actorRoles: [...staff.roles],
        targetType: "title",
        targetId: id,
        result: "SUCCESS" as const,
        requestId,
      };
      if (mutation.action === "delete" || mutation.action === "restore") {
        const deleting = mutation.action === "delete";
        if (deleting === Boolean(row.deletedAt))
          throw new CatalogueEditError(
            "INVALID_TRANSITION",
            deleting
              ? "This title is already deleted."
              : "Only deleted titles can be restored.",
          );
        if (deleting && !(await cancelDeletedTitleArtwork(tx, id)))
          throw new CatalogueEditError(
            "INVALID_TRANSITION",
            "Artwork is being processed or maintained. Try deleting this title after that work finishes.",
          );
        const deletedAt = deleting ? nextTimestamp : null;
        await tx.title.update({
          where: { id },
          data: {
            deletedAt,
            publicationStatus: "DRAFT",
            updatedAt: nextTimestamp,
          },
        });
        await appendAuditEvent(tx, {
          ...audit,
          action: deleting
            ? "catalogue.title.deleted"
            : "catalogue.title.restored",
          changes: {
            deletedAt: {
              before: row.deletedAt?.toISOString() ?? null,
              after: deletedAt?.toISOString() ?? null,
            },
            publicationStatus: {
              before: row.publicationStatus,
              after: "DRAFT",
            },
          },
        });
        const updated = await loadTitle(tx, id, true);
        return view(
          tx,
          updated,
          deleting ? [] : await publicationBlockers(tx, updated),
        );
      }
      if (mutation.action === "save") {
        const { changed, data } = await saveTitle(tx, row, mutation.changes);
        const bios = mutation.changes.personBiographies ?? [];
        distinct(bios, ({ personId }) => personId);
        for (const edit of [...bios].sort((a, b) =>
          a.personId.localeCompare(b.personId),
        )) {
          const where = {
            id: edit.personId,
            credits: { some: { titleId: id } },
          };
          const person = await tx.person.findFirst({
            where,
            select: { biography: true, updatedAt: true },
          });
          if (!person) invalid("This person has no credit on this title.");
          const revision = new Date(edit.revision);
          const stale = () =>
            new CatalogueEditError(
              "STALE",
              "A contributor’s biography changed elsewhere. Reload to see the latest version.",
            );
          if (person.updatedAt.getTime() !== revision.getTime()) throw stale();
          if (person.biography === edit.biography) continue;
          const saved = await tx.person.updateMany({
            where: { ...where, updatedAt: revision },
            data: {
              biography: edit.biography,
              updatedAt: new Date(Math.max(Date.now(), revision.getTime() + 1)),
            },
          });
          if (!saved.count) throw stale();
          await appendAuditEvent(tx, {
            ...audit,
            action: "catalogue.person.biography_edited",
            targetType: "person",
            targetId: edit.personId,
            changes: { catalogueFields: ["biography"] },
          });
          if (!changed.includes("personBiographies"))
            changed.push("personBiographies");
        }
        if (!changed.length)
          return view(tx, row, await publicationBlockers(tx, row));
        await tx.title.update({
          where: { id },
          data: { ...data, updatedAt: nextTimestamp },
        });
        const updated = await loadTitle(tx, id);
        if (
          invalidSeriesDates(updated) &&
          (day(updated.primaryReleaseDate) !== day(row.primaryReleaseDate) ||
            day(updated.series?.lastAirDate) !== day(row.series?.lastAirDate))
        ) {
          invalid("The last air date cannot precede the first air date.");
        }
        const blockers = await publicationBlockers(tx, updated);
        // An already published title must remain publishable after a metadata edit.
        if (updated.publicationStatus === "PUBLISHED" && blockers.length) {
          throw new CatalogueEditError(
            "NOT_READY",
            "Unpublish this title before saving changes that make it incomplete.",
            blockers,
          );
        }
        await appendAuditEvent(tx, {
          ...audit,
          action: "catalogue.title.edited",
          changes: { catalogueFields: changed },
        });
        return view(tx, updated, blockers);
      }
      if (mutation.action === "approve") {
        if (
          row.publicationStatus !== "DRAFT" ||
          row.reviewStatus === "APPROVED"
        )
          throw new CatalogueEditError(
            "INVALID_TRANSITION",
            "Only a draft awaiting approval can be reviewed here.",
          );
        const blockers = (await publicationBlockers(tx, row)).filter(
          (blocker) => blocker !== "REVIEW_REQUIRED",
        );
        const content = blockers.filter(
          (blocker) => blocker !== "POSTER_REQUIRED",
        );
        if (content.length)
          throw new CatalogueEditError(
            "NOT_READY",
            "Resolve the editorial requirements first.",
            [...blockers, "REVIEW_REQUIRED"],
          );
        await tx.title.update({
          where: { id },
          data: { reviewStatus: "APPROVED", updatedAt: nextTimestamp },
        });
        await appendAuditEvent(tx, {
          ...audit,
          action: "catalogue.title.approved",
          changes: {
            reviewStatus: { before: row.reviewStatus, after: "APPROVED" },
          },
        });
        return view(tx, await loadTitle(tx, id), blockers);
      }
      const publish = mutation.action === "publish";
      if (
        publish
          ? row.publicationStatus !== "DRAFT"
          : row.publicationStatus !== "PUBLISHED"
      ) {
        throw new CatalogueEditError(
          "INVALID_TRANSITION",
          "This publication action is unavailable for the current status.",
        );
      }
      // Same slot lock as media activation, rollback and cleanup. Re-read after locking.
      if (publish)
        await tx.$queryRaw`SELECT id FROM media_assets WHERE title_id = ${id} AND purpose = 'POSTER' FOR UPDATE`;
      const blockers = await publicationBlockers(tx, row);
      if (publish && blockers.length)
        throw new CatalogueEditError(
          "NOT_READY",
          "Resolve the publication requirements first.",
          blockers,
        );
      const unifiedChildren =
        publish && row.type === "GAME"
          ? await findUnifiedPublishGameChildren(
              tx,
              id,
              row.reviewStatus,
              row.publicationStatus,
            )
          : [];
      if (publish && mutation.expectedImportedChildIds !== undefined) {
        const actualIds = unifiedChildren.map((item) => item.id).sort();
        const expectedIds = [...mutation.expectedImportedChildIds].sort();
        if (!isDeepStrictEqual(actualIds, expectedIds)) {
          throw new CatalogueEditError(
            "STALE",
            "The eligible additional content changed before publication. Reload to review the updated list.",
          );
        }
      }
      const publicationStatus = publish ? "PUBLISHED" : "DRAFT";
      await tx.title.update({
        where: { id },
        data: { publicationStatus, updatedAt: nextTimestamp },
      });
      await appendAuditEvent(tx, {
        ...audit,
        action: publish
          ? "catalogue.title.published"
          : "catalogue.title.unpublished",
        changes: {
          publicationStatus: {
            before: row.publicationStatus,
            after: publicationStatus,
          },
        },
      });
      if (publish && unifiedChildren.length) {
        try {
          await publishUnifiedGameChildren(
            tx,
            staff,
            requestId,
            id,
            unifiedChildren,
          );
        } catch (error) {
          if (error instanceof GameChildError) {
            if (error.code === "CONFLICT") {
              throw new CatalogueEditError(
                "STALE",
                "The eligible additional content changed before publication. Reload to review the updated list.",
              );
            }
            throw new CatalogueEditError(
              "NOT_READY",
              "One or more reviewed children cannot be published because of invalid or unavailable references.",
            );
          }
          throw error;
        }
      }
      return view(tx, await loadTitle(tx, id), blockers);
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2003", "P2025"].includes(error.code)
    )
      invalid(
        "A duplicate or unavailable catalogue reference prevented saving.",
      );
    throw error;
  }
}

export async function searchCatalogueEntities(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  kind: CatalogueEntityKind,
  query: string,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_UPDATE);
  const title = await db.title.findFirst({
    where: { id: titleId, deletedAt: null },
    select: { type: true, isAnime: true },
  });
  if (!title)
    throw new CatalogueEditError("NOT_FOUND", "This title is unavailable.");
  const name = { contains: query, mode: "insensitive" } as const;
  const options = {
    select: { id: true, name: true } as const,
    orderBy: [{ name: "asc" } as const, { id: "asc" } as const],
    take: 20,
  };
  const taxonomy = {
    name,
    status: "ACTIVE" as const,
    mediaTypes: { has: title.type },
    ...(!title.isAnime && { requiresAnimeEvidence: false }),
  };
  switch (kind) {
    case "person": {
      const [people, imported] = await Promise.all([
        db.person.findMany({
          ...options,
          where: { name },
          select: { ...options.select, birthday: true, placeOfBirth: true },
        }),
        importedContributors(db, titleId),
      ]);
      const nameQuery = normalizeName(query).toLowerCase();
      const matches = imported
        .filter(({ person }) =>
          normalizeName(person.name).toLowerCase().includes(nameQuery),
        )
        .slice(0, 20);
      const mappings = matches.length
        ? await db.personProviderMapping.findMany({
            where: {
              OR: matches.map(({ person }) => ({
                provider: person.identity.provider,
                providerPersonId: person.identity.id,
              })),
            },
            select: {
              provider: true,
              providerPersonId: true,
              person: { select: options.select },
            },
          })
        : [];
      const byProvider = new Map(
        mappings.map(({ provider, providerPersonId, person }) => [
          `${provider}:${providerPersonId}`,
          person,
        ]),
      );
      const results = new Map(
        people.map(({ id, name, birthday, placeOfBirth }) => [
          id,
          {
            id,
            name,
            detail: [birthday?.getUTCFullYear(), placeOfBirth]
              .filter(Boolean)
              .join(" · "),
          },
        ]),
      );
      for (const { id, person } of matches) {
        const mapped = byProvider.get(
          `${person.identity.provider}:${person.identity.id}`,
        );
        const key = mapped?.id ?? id;
        if (!results.has(key))
          results.set(key, {
            id: key,
            name: mapped?.name ?? person.name,
            detail: "From this title’s import",
          });
      }
      return [...results.values()];
    }
    case "company":
      return db.company.findMany({ ...options, where: { name } });
    case "franchise":
      return (await searchCatalogueFranchises(db, query)).map(
        ({ id, name, type }) => ({
          id,
          name,
          type,
          detail: type.toLowerCase().replaceAll("_", " "),
        }),
      );
    case "platform":
      return db.platform.findMany({ ...options, where: { name } });
    case "watchProvider":
      return db.watchProvider.findMany({ ...options, where: { name } });
    case "genre":
      return db.genre.findMany({ ...options, where: taxonomy });
    case "keyword":
      return db.keyword.findMany({ ...options, where: taxonomy });
    case "title":
      return (
        await db.title.findMany({
          where: { title: name, deletedAt: null, id: { not: titleId } },
          select: {
            id: true,
            title: true,
            type: true,
            primaryReleaseDate: true,
          },
          orderBy: [{ title: "asc" }, { id: "asc" }],
          take: 20,
        })
      ).map((row) => ({
        id: row.id,
        name: row.title,
        detail: [
          row.type.toLowerCase(),
          row.primaryReleaseDate?.getUTCFullYear(),
        ]
          .filter(Boolean)
          .join(" · "),
      }));
  }
}

export async function findPublishedCatalogueTitle(
  db: PrismaClient,
  slug: string,
) {
  if (!publicCatalogueSlug.safeParse(slug).success) return null;
  const title = await db.title.findFirst({
    where: {
      slug,
      ...publicCatalogueVisibility,
    },
    select: {
      id: true,
      title: true,
      overview: true,
      type: true,
      primaryReleaseDate: true,
      partialReleaseDate: true,
      media: {
        where: {
          purpose: "POSTER",
          visibility: "PUBLIC",
        },
        select: titlePosterSelect,
      },
    },
  });
  if (!title) return null;
  const {
    id,
    media: [poster],
    primaryReleaseDate,
    partialReleaseDate,
    ...summary
  } = title;
  const date = release(primaryReleaseDate, partialReleaseDate);
  return {
    ...summary,
    releaseYear:
      date?.precision === "DAY"
        ? Number(date.date.slice(0, 4))
        : (date?.year ?? null),
    posterUrl: completeTitlePoster(id, poster)
      ? catalogueArtworkUrl(
          poster?.currentVersion?.variants.find(({ type }) => type === "MASTER")
            ?.objectKey,
        )
      : null,
  };
}
