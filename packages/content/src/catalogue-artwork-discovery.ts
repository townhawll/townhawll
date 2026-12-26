import type { StaffContext } from "@townhawll/auth/staff-context";
import type { PrismaClient } from "@townhawll/db/runtime-client";
import type { MediaCandidate } from "@townhawll/integrations/contracts";
import {
  providerIdentityKey,
  providerIdentitySchema,
  type ProviderIdentity,
} from "@townhawll/integrations/identity";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import {
  isSupportedMediaSource,
  mediaCandidateKey,
  rankMediaCandidates,
} from "@townhawll/integrations/selection";
import { z } from "zod";
import { catalogueTitleId } from "./catalogue-edit-contracts.ts";
import { catalogueArtworkProviders } from "./discovery-providers.ts";
import { EditorialDraftError } from "./editorial/contracts.ts";
import {
  catalogueArtworkTarget,
  replaceCatalogueArtworkFromUrl,
  resolveCatalogueArtworkTarget,
} from "./editorial/media.ts";
import type { MediaDispatchScheduler } from "./media-dispatch.ts";

export const discoverCatalogueArtworkRequest = catalogueArtworkTarget.extend({
  action: z.literal("discoverArtwork"),
});
export const selectCatalogueArtworkRequest = catalogueArtworkTarget.extend({
  action: z.literal("selectProviderArtwork"),
  key: z.string().min(1).max(4096),
  revision: z.int().nonnegative().nullable(),
  selectionId: catalogueTitleId.nullable(),
});

function mappedIdentities(
  mappings: { provider: string; providerId: string }[],
) {
  return mappings
    .flatMap(({ provider, providerId }) => {
      const [entity, id, ...rest] = providerId.split(":");
      const identity = providerIdentitySchema.safeParse({
        provider,
        entity,
        id,
      });
      return identity.success && !rest.length ? [identity.data] : [];
    })
    .sort((left, right) =>
      providerIdentityKey(left).localeCompare(providerIdentityKey(right)),
    );
}

type Lookup = {
  identity: ProviderIdentity;
  seriesId?: string;
  load: () => Promise<{ images: MediaCandidate[]; partial: boolean }>;
};

function lookups(
  target: Awaited<ReturnType<typeof resolveCatalogueArtworkTarget>>,
) {
  const identities = mappedIdentities(target.mappings);
  if (target.kind === "SEASON") {
    const parents = mappedIdentities(target.title.providerMappings).filter(
      (identity) =>
        identity.provider === "TMDB" && identity.entity === "series",
    );
    return identities
      .filter(
        (identity) =>
          identity.provider === "TMDB" && identity.entity === "season",
      )
      .flatMap((identity): Lookup[] =>
        parents.map(({ id: seriesId }) => ({
          identity,
          seriesId,
          load: () =>
            catalogueArtworkProviders.tmdb({
              entity: "season",
              id: identity.id,
              seriesId,
              seasonNumber: target.seasonNumber,
            }),
        })),
      );
  }
  return identities.flatMap((identity): Lookup[] => {
    const { provider, entity, id } = identity;
    if (
      provider === "IGDB" &&
      entity === "game" &&
      target.kind === "TITLE" &&
      target.title.type === "GAME"
    )
      return [{ identity, load: () => catalogueArtworkProviders.igdb(id) }];
    if (
      provider === "TMDB" &&
      ((entity === "person" && target.kind === "PERSON") ||
        (target.kind === "TITLE" &&
          ((entity === "movie" && target.title.type === "MOVIE") ||
            (entity === "series" && target.title.type === "SERIES"))))
    )
      return [
        {
          identity,
          load: () => catalogueArtworkProviders.tmdb({ entity, id }),
        },
      ];
    return [];
  });
}

async function findProviderArtwork(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  input: z.infer<typeof catalogueArtworkTarget>,
) {
  const target = await resolveCatalogueArtworkTarget(db, staff, titleId, input);
  const sources = lookups(target);
  const results = await Promise.allSettled(
    sources.slice(0, 6).map(async (source) => {
      const result = await source.load();
      const key = providerIdentityKey(source.identity);
      const images = result.images.filter(
        (image) =>
          image.owner.kind === target.kind &&
          providerIdentityKey(image.owner.identity) === key &&
          providerIdentityKey(image.provenance.identity) === key &&
          isSupportedMediaSource(image),
      );
      let eligible = images.filter(({ purpose }) => purpose === input.purpose);
      if (target.kind === "TITLE" && input.purpose !== "PERSON_IMAGE") {
        const ranked = rankMediaCandidates(
          images.slice(0, 2000),
          {
            identity: source.identity,
            mappings: [],
            type: target.title.type,
            names: [],
            originalLanguage: null,
            gameType: null,
          },
          input.purpose,
        );
        eligible = [
          ...(ranked.recommended ? [ranked.recommended.candidate] : []),
          ...ranked.alternatives.map(({ candidate }) => candidate),
        ];
      }
      return {
        candidates: eligible.slice(0, 48).map((image) => ({
          image,
          seriesId: source.seriesId,
          key: mediaCandidateKey(image),
        })),
        partial: result.partial,
      };
    }),
  );
  const candidates = new Map(
    results.flatMap((result) =>
      result.status === "fulfilled"
        ? result.value.candidates.map((item) => [item.key, item] as const)
        : [],
    ),
  );
  return {
    candidates,
    status: !sources.length
      ? ("unmapped" as const)
      : results.every((result) => result.status === "rejected")
        ? ("unavailable" as const)
        : sources.length > results.length ||
            results.some(
              (result) => result.status === "rejected" || result.value.partial,
            )
          ? ("partial" as const)
          : ("available" as const),
  };
}

export async function discoverCatalogueArtwork(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  input: z.infer<typeof discoverCatalogueArtworkRequest>,
) {
  const { candidates, status } = await findProviderArtwork(
    db,
    staff,
    titleId,
    input,
  );
  return {
    status,
    choices: [...candidates.values()].map(({ image, key }) => ({
      key,
      previewUrl: providerPreviewImageUrl(image),
      largePreviewUrl: providerPreviewImageUrl(image, "preview"),
      provider: image.provenance.identity.provider,
      width: image.width,
      height: image.height,
      language: image.languageCode,
    })),
  };
}

export type CatalogueArtworkDiscovery = Awaited<
  ReturnType<typeof discoverCatalogueArtwork>
>;

export async function selectCatalogueProviderArtwork(
  db: PrismaClient,
  staff: StaffContext,
  titleId: string,
  input: z.infer<typeof selectCatalogueArtworkRequest>,
  requestId: string,
  scheduleDispatch?: MediaDispatchScheduler,
) {
  const { candidates, status } = await findProviderArtwork(
    db,
    staff,
    titleId,
    input,
  );
  const candidate = candidates.get(input.key);
  if (!candidate)
    throw new EditorialDraftError(
      status === "unavailable" || status === "partial"
        ? "MEDIA_DISCOVERY_UNAVAILABLE"
        : "MEDIA_CANDIDATE_UNAVAILABLE",
    );
  await replaceCatalogueArtworkFromUrl(
    db,
    staff,
    titleId,
    { ...input, action: "manualMedia", url: candidate.image.sourceUrl },
    requestId,
    scheduleDispatch,
    candidate,
  );
}
