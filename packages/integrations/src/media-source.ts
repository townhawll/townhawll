const imageSources = {
  "image.tmdb.org": { provider: "TMDB", path: /^\/t\/p\// },
  "images.igdb.com": { provider: "IGDB", path: /^\/igdb\/image\/upload\// },
  "shared.steamstatic.com": { provider: "STEAM", path: /^\/steam\/apps\// },
  "cdn.akamai.steamstatic.com": { provider: "STEAM", path: /^\/steam\/apps\// },
  "cdn.cloudflare.steamstatic.com": {
    provider: "STEAM",
    path: /^\/steam\/apps\//,
  },
} as const;

export type CatalogueImageHostname = keyof typeof imageSources;

export function isCatalogueImageHostname(
  hostname: string,
): hostname is CatalogueImageHostname {
  return Object.hasOwn(imageSources, hostname);
}

export function catalogueImageProvider(url: URL) {
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !isCatalogueImageHostname(url.hostname)
  )
    return null;
  const source = imageSources[url.hostname];
  return source.path.test(url.pathname) ? source.provider : null;
}
