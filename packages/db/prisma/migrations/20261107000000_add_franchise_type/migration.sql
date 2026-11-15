-- Existing franchises retain their identity, mappings and memberships.
CREATE TYPE "FranchiseType" AS ENUM ('SERIES', 'SHARED_UNIVERSE', 'FRANCHISE');

ALTER TABLE "franchises"
ADD COLUMN "type" "FranchiseType" NOT NULL DEFAULT 'FRANCHISE';
