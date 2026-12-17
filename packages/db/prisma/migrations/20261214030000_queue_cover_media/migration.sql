BEGIN;

CREATE TYPE "CoverMediaState" AS ENUM ('STAGING', 'QUEUED', 'PROCESSING', 'READY', 'FAILED', 'CANCELLED');
CREATE TYPE "CoverMediaScope" AS ENUM ('collections', 'franchises');

CREATE TABLE "cover_media_jobs" (
  "id" UUID NOT NULL,
  "scope" "CoverMediaScope" NOT NULL,
  "owner_id" TEXT NOT NULL,
  "selected" BOOLEAN NOT NULL DEFAULT true,
  "state" "CoverMediaState" NOT NULL DEFAULT 'STAGING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lease_until" TIMESTAMP(3),
  "lease_token" UUID,
  "dispatch_after" TIMESTAMP(3),
  "cleanup_after" TIMESTAMP(3),
  "obsolete_key" TEXT,
  "failure_code" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cover_media_jobs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cover_media_jobs_selected_owner_key" ON "cover_media_jobs"("scope", "owner_id") WHERE "selected";
CREATE INDEX "cover_media_jobs_scope_owner_id_selected_idx" ON "cover_media_jobs"("scope", "owner_id", "selected");
CREATE INDEX "cover_media_jobs_dispatch_after_idx" ON "cover_media_jobs"("dispatch_after");
CREATE INDEX "cover_media_jobs_cleanup_after_idx" ON "cover_media_jobs"("cleanup_after");

COMMIT;
