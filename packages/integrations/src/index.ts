// Pure contracts only. Privileged transport/config require explicit server subpaths.
export * from "./contracts.ts";
export * from "./catalogue-candidates.ts";
export * from "./game-candidates.ts";
export * from "./game-supplements.ts";
export {
  providerIdentitySchema,
  providerIdentityKey,
  providerMappingKey,
  steamAppIdentitySchema,
} from "./identity.ts";
export type {
  CatalogueProvider,
  ProviderIdentity,
  SteamAppIdentity,
} from "./identity.ts";
