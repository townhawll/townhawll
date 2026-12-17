import { PrismaPg } from "@prisma/adapter-pg";
import { loadDbEnvironment } from "@townhawll/config/server-env";

import { PrismaClient } from "../generated/prisma/client.ts";
import { resolveDatabaseUrl } from "./database-url.ts";

const environment = loadDbEnvironment();
const adapter = new PrismaPg({
  connectionString: resolveDatabaseUrl(environment.DATABASE_URL),
  connectionTimeoutMillis: 5_000,
});

const globalForDb = globalThis as typeof globalThis & {
  townhawllDb?: PrismaClient;
};

export const db = globalForDb.townhawllDb ?? new PrismaClient({ adapter });

if (environment.NODE_ENV !== "production") {
  globalForDb.townhawllDb = db;
}

export {
  AccountStatus,
  ContentFocus,
  StaffRole,
  TitleType,
  PublicationStatus,
  ReviewStatus,
  MovieStatus,
  SeriesStatus,
  GameReleaseStatus,
  GameType,
  GameMode,
  SystemPlatform,
  RequirementTier,
  KeywordType,
  TaxonomyStatus,
  DiscoveryKeywordGroup,
  CreditType,
  CompanyRole,
  FranchiseType,
  TitleRelationType,
  IndustryAwardResult,
  MediaPurpose,
  MediaSourceType,
  MediaVisibility,
  MediaProcessingStatus,
  MediaVariantType,
  VideoType,
  CatalogueImportType,
  CatalogueImportStatus,
  AdminAuditResult,
  AiEnrichmentTask,
  AiEnrichmentStatus,
  AiDispatchStatus,
  AiAttemptStatus,
  AiProposalStatus,
} from "../generated/prisma/client.ts";
export type { Prisma } from "../generated/prisma/client.ts";
