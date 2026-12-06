BEGIN;

LOCK TABLE "media_assets" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "media_assets"
        WHERE "purpose" = 'LOGO' OR "source_type" = 'LOGO'
    ) THEN
        RAISE EXCEPTION 'Catalogue logo media still exists. Review these assets before removing the logo enum values.';
    END IF;
END;
$$;

ALTER TYPE "MediaPurpose" RENAME TO "MediaPurpose_old";
ALTER TYPE "MediaSourceType" RENAME TO "MediaSourceType_old";

CREATE TYPE "MediaPurpose" AS ENUM (
    'POSTER', 'HERO_ART', 'PERSON_IMAGE', 'AVATAR', 'COLLECTION_COVER', 'PROFILE_BANNER'
);
CREATE TYPE "MediaSourceType" AS ENUM (
    'POSTER', 'BACKDROP', 'ARTWORK', 'COVER', 'PROFILE', 'UPLOAD', 'SCREENSHOT'
);

-- The purpose check contains literals typed with the previous enum.
ALTER TABLE "media_assets"
    DROP CONSTRAINT "media_assets_supported_purpose_check",
    ALTER COLUMN "purpose" TYPE "MediaPurpose" USING ("purpose"::text::"MediaPurpose"),
    ALTER COLUMN "source_type" TYPE "MediaSourceType" USING ("source_type"::text::"MediaSourceType");

ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_supported_purpose_check"
    CHECK (purpose NOT IN ('AVATAR', 'COLLECTION_COVER', 'PROFILE_BANNER'));

DROP TYPE "MediaPurpose_old";
DROP TYPE "MediaSourceType_old";

COMMIT;
