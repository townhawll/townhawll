import { z } from "zod";
import {
  watchUrlSchema,
  watchAccessTypeSchema,
} from "@townhawll/integrations/catalogue-candidates";
import type { ProviderIdentity } from "@townhawll/integrations/identity";

/** Canonical provider references are distinct from external TMDB identities. */
export const manualWatchAvailabilitySchema = z.strictObject({
  watchProviderId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  regionCode: z.string().regex(/^[A-Z]{2}$/),
  accessType: watchAccessTypeSchema,
  watchUrl: watchUrlSchema.optional(),
});
export type ManualWatchAvailability = z.infer<
  typeof manualWatchAvailabilitySchema
>;
export interface WatchProviderOption {
  id: string;
  name: string;
}

const domains: Record<string, readonly string[]> = {
  netflix: ["netflix.com"],
  primevideo: ["primevideo.com", "amazon.in", "amazon.com"],
  amazonprimevideo: ["primevideo.com", "amazon.in", "amazon.com"],
  primevideowithads: ["primevideo.com", "amazon.in", "amazon.com"],
  amazonprimevideowithads: ["primevideo.com", "amazon.in", "amazon.com"],
  jiohotstar: ["hotstar.com", "jiohotstar.com"],
  hotstar: ["hotstar.com", "jiohotstar.com"],
  disneyhotstar: ["hotstar.com", "jiohotstar.com"],
  disneyplushotstar: ["hotstar.com", "jiohotstar.com"],
  crunchyroll: ["crunchyroll.com"],
  sonyliv: ["sonyliv.com"],
  zee5: ["zee5.com"],
  appletv: ["tv.apple.com"],
  appletvplus: ["tv.apple.com"],
  youtube: ["youtube.com", "youtu.be"],
  youtubepremium: ["youtube.com", "youtu.be"],
};
export function watchUrlError(
  providerName: string,
  value: string | null | undefined,
): string | null {
  if (value == null || !value.trim()) return null;
  const parsed = watchUrlSchema.safeParse(value);
  if (!parsed.success || !parsed.data)
    return "Use an absolute HTTPS URL, up to 2,048 characters.";
  const key = providerName
    .toLowerCase()
    .replace(/\+/g, "plus")
    .replace(/[^a-z0-9]/g, "");
  const approved = Object.hasOwn(domains, key) ? domains[key] : undefined;
  const host = new URL(parsed.data).hostname;
  if (
    approved &&
    !approved.some((domain) => host === domain || host.endsWith(`.${domain}`))
  )
    return `Use a direct link on ${providerName}'s website.`;
  return null;
}
export function watchProviderMatchesIdentity(
  provider: { provider: string; providerId: string },
  identity: ProviderIdentity,
) {
  return (
    provider.provider.toUpperCase() === identity.provider &&
    (provider.providerId === identity.id ||
      provider.providerId === `${identity.entity}:${identity.id}`)
  );
}
