BEGIN;

LOCK TABLE "media_assets" IN SHARE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "media_assets"
        GROUP BY "title_id", "season_id", "person_id", "purpose"
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate catalogue artwork slots exist. Review their versions and active selections before applying this migration.';
    END IF;
END;
$$;

CREATE UNIQUE INDEX "media_assets_title_id_purpose_key" ON "media_assets"("title_id", "purpose");
CREATE UNIQUE INDEX "media_assets_season_id_purpose_key" ON "media_assets"("season_id", "purpose");
CREATE UNIQUE INDEX "media_assets_person_id_purpose_key" ON "media_assets"("person_id", "purpose");

DROP INDEX "media_assets_title_id_purpose_idx";
DROP INDEX "media_assets_season_id_purpose_idx";
DROP INDEX "media_assets_person_id_purpose_idx";

ALTER TABLE "media_asset_versions"
    ADD COLUMN "provider_source_url" TEXT,
    ADD COLUMN "source_byte_size" BIGINT,
    ADD COLUMN "claim_token" TEXT,
    ADD COLUMN "claim_expires_at" TIMESTAMP(3),
    ADD COLUMN "failure_retryable" BOOLEAN;

COMMIT;
