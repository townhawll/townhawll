import {
  ageRatingBucketSchema,
  calendarDateSchema,
  releaseDateSchema,
} from "@townhawll/integrations/contracts";
import {
  watchAccessTypeSchema,
  watchUrlSchema,
} from "@townhawll/integrations/catalogue-candidates";
import { z } from "zod";
import { parseEditorialVideoUrl } from "./editorial/policy.ts";
import { manualFranchisesSchema } from "./franchise-contracts.ts";

export const catalogueTitleId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const catalogueEntityKinds = [
  "person",
  "title",
  "franchise",
  "company",
  "genre",
  "keyword",
  "platform",
  "watchProvider",
] as const;
export type CatalogueEntityKind = (typeof catalogueEntityKinds)[number];
export const catalogueLookup = z.object({
  kind: z.enum(catalogueEntityKinds),
  q: z.string().trim().min(2).max(120),
});
export const catalogueRevision = z.iso.datetime({ precision: 3 });
const id = catalogueTitleId;
const short = z.string().trim().min(1).max(300);
const text = short.nullable();
const shortCode = z
  .string()
  .trim()
  .regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/)
  .nullable();
const codes = z.array(shortCode.unwrap()).max(35);
const country = z
  .string()
  .trim()
  .regex(/^[A-Z]{2}$/);
const count = z.int().min(0).max(10_000_000).nullable();
const minutes = z.int().min(1).max(10_000_000).nullable();
const day = calendarDateSchema.nullable();
const releaseStatus = z.enum([
  "RELEASED",
  "UPCOMING",
  "DELAYED",
  "CANCELLED",
  "EARLY_ACCESS",
  "UNKNOWN",
]);
const videoKind = z.enum(["TRAILER", "TEASER", "GAMEPLAY", "OTHER"]);
const row = { id: id.optional() };

export const catalogueEdit = z.strictObject({
  details: z
    .strictObject({
      title: short,
      originalTitle: text,
      overview: z.string().trim().max(5000).nullable(),
      release: releaseDateSchema.nullable(),
      isAnime: z.boolean(),
    })
    .partial()
    .optional(),
  rating: z
    .strictObject({
      normalizedAgeRating: ageRatingBucketSchema.nullable(),
      effectiveCertification: text,
      effectiveCertificationCountry: country.nullable(),
      effectiveCertificationSystem: text,
    })
    .refine(
      (value) =>
        value.normalizedAgeRating ||
        !(
          value.effectiveCertification ||
          value.effectiveCertificationCountry ||
          value.effectiveCertificationSystem
        ),
      "Choose an age rating to record a certification.",
    )
    .optional(),
  movie: z
    .strictObject({
      status: z.enum([
        "PLANNED",
        "IN_PRODUCTION",
        "POST_PRODUCTION",
        "RELEASED",
        "CANCELED",
        "UNKNOWN",
      ]),
      runtimeMinutes: minutes,
      originalLanguageCode: shortCode,
      dubbedLanguageCodes: codes,
      productionCountryCodes: z.array(country).max(35),
    })
    .partial()
    .optional(),
  series: z
    .strictObject({
      status: z.enum([
        "RETURNING",
        "ENDED",
        "CANCELED",
        "IN_PRODUCTION",
        "PLANNED",
        "UNKNOWN",
      ]),
      lastAirDate: day,
      averageEpisodeRuntime: minutes,
      numberOfSeasons: count,
      numberOfEpisodes: count,
      originalLanguageCode: shortCode,
      dubbedLanguageCodes: codes,
      originCountryCodes: z.array(country).max(35),
    })
    .partial()
    .optional(),
  game: z
    .strictObject({
      releaseStatus,
      gameType: z.enum([
        "MAIN_GAME",
        "DLC",
        "EXPANSION",
        "STANDALONE_EXPANSION",
        "REMAKE",
        "REMASTER",
        "EDITION",
        "BUNDLE",
        "OTHER",
      ]),
      primaryLanguageCode: shortCode,
      audioLanguageCodes: codes,
      modes: z
        .array(
          z.enum([
            "SINGLE_PLAYER",
            "MULTIPLAYER",
            "CO_OP",
            "MMO",
            "SPLIT_SCREEN",
          ]),
        )
        .max(5),
    })
    .partial()
    .optional(),
  aliases: z
    .array(z.strictObject({ ...row, name: short, languageCode: shortCode }))
    .max(200)
    .optional(),
  genres: z.array(id).max(100).optional(),
  keywords: z.array(id).max(300).optional(),
  credits: z
    .array(
      z.strictObject({
        ...row,
        personId: z.union([id, z.string().regex(/^imported:\d{1,6}$/)]),
        type: z.enum(["CAST", "CREW", "CREATOR"]),
        characterName: text,
        job: text,
        department: text,
        displayOrder: count,
        featuredOrder: count,
      }),
    )
    .max(1000)
    .optional(),
  companies: z
    .array(
      z.strictObject({
        companyId: id,
        role: z.enum([
          "DEVELOPER",
          "PUBLISHER",
          "PRODUCTION_COMPANY",
          "STUDIO",
          "NETWORK",
        ]),
      }),
    )
    .max(100)
    .optional(),
  franchises: z.array(id).max(100).optional(),
  personBiographies: z
    .array(
      z.strictObject({
        personId: id,
        revision: catalogueRevision,
        biography: z.string().trim().min(1).max(100000).nullable(),
      }),
    )
    .max(100)
    .optional(),
  manualFranchises: manualFranchisesSchema.optional(),
  relations: z
    .array(
      z.strictObject({
        targetTitleId: id,
        type: z.enum([
          "DLC",
          "EXPANSION",
          "STANDALONE_EXPANSION",
          "EDITION",
          "REMAKE",
          "REMASTER",
          "SEQUEL",
          "PREQUEL",
          "SPIN_OFF",
          "REBOOT",
          "ADAPTATION",
          "RELATED",
        ]),
      }),
    )
    .max(150)
    .optional(),
  seasons: z
    .array(
      z.strictObject({
        ...row,
        seasonNumber: z.int().min(0).max(9999),
        name: text,
        airDate: day,
        episodeCount: count,
      }),
    )
    .max(200)
    .optional(),
  platforms: z
    .array(
      z.strictObject({
        platformId: id,
        release: releaseDateSchema.nullable(),
        releaseStatus: releaseStatus.nullable(),
      }),
    )
    .max(100)
    .optional(),
  completion: z
    .strictObject({
      mainStoryMinutes: minutes,
      mainPlusExtraMinutes: minutes,
      completionistMinutes: minutes,
    })
    .optional(),
  requirements: z
    .array(
      z.strictObject({
        platform: z.enum(["WINDOWS", "MACOS", "LINUX"]),
        tier: z.enum(["MINIMUM", "RECOMMENDED"]),
        os: text,
        cpu: text,
        gpu: text,
        ramMb: count,
        storageMb: count,
        directX: text,
        additionalNotes: z.string().trim().max(4000).nullable(),
      }),
    )
    .max(6)
    .optional(),
  availability: z
    .array(
      z.strictObject({
        ...row,
        watchProviderId: id,
        regionCode: country,
        accessType: watchAccessTypeSchema.nullable(),
        watchUrl: watchUrlSchema,
      }),
    )
    .max(300)
    .optional(),
  videos: z
    .array(
      z
        .strictObject({
          ...row,
          platform: z.enum(["YouTube", "Vimeo"]),
          externalKey: z
            .string()
            .trim()
            .regex(/^[a-zA-Z0-9_-]{1,64}$/),
          type: videoKind,
          name: text,
          official: z.boolean().nullable(),
          languageCode: shortCode,
          selected: z.boolean(),
          isPrimary: z.boolean(),
        })
        .refine(
          ({ platform, externalKey }) =>
            !!parseEditorialVideoUrl(
              platform === "YouTube"
                ? `https://youtu.be/${externalKey}`
                : `https://vimeo.com/${externalKey}`,
            ),
          "Enter a valid YouTube or Vimeo video ID.",
        ),
    )
    .max(200)
    .optional(),
});

export type CatalogueEdit = z.infer<typeof catalogueEdit>;
export const catalogueMutation = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("save"),
    revision: catalogueRevision,
    changes: catalogueEdit,
  }),
  z.strictObject({
    action: z.enum(["approve", "publish", "unpublish", "delete", "restore"]),
    revision: catalogueRevision,
    confirmed: z.literal(true),
    expectedImportedChildIds: z.array(catalogueTitleId).max(200).optional(),
  }),
]);
