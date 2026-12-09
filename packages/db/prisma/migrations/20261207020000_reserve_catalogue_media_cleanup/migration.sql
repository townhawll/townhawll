BEGIN;
ALTER TYPE "MediaProcessingStatus" ADD VALUE 'DELETING';
ALTER TYPE "MediaProcessingStatus" ADD VALUE 'DELETED';
ALTER TABLE "media_asset_versions"
    ADD COLUMN "cleanup_blocked" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "deleted_at" TIMESTAMP(3);

-- Historical attempts did not record whether an expired upload claim was taken over.
UPDATE "media_asset_versions"
SET "cleanup_blocked" = true
WHERE "status" <> 'PENDING';
COMMIT;
