CREATE TYPE "CollectionSource" AS ENUM ('COMMUNITY', 'EDITORIAL');

ALTER TABLE "collections"
  ALTER COLUMN "owner_id" DROP NOT NULL,
  ADD COLUMN "source" "CollectionSource" NOT NULL DEFAULT 'COMMUNITY',
  ADD COLUMN "published_at" TIMESTAMP(3),
  ADD COLUMN "featured" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "collections_source_check" CHECK (
    ("source" = 'COMMUNITY' AND "owner_id" IS NOT NULL AND "published_at" IS NULL AND NOT "featured")
    OR
    ("source" = 'EDITORIAL' AND "owner_id" IS NULL AND "visibility" = 'PRIVATE'
     AND (NOT "featured" OR ("published_at" IS NOT NULL AND "deleted_at" IS NULL)))
  );

CREATE INDEX "collections_source_deleted_at_published_at_idx" ON "collections"("source", "deleted_at", "published_at");
