CREATE TYPE "AgeRatingSource" AS ENUM ('AUTOMATIC', 'MANUAL');

ALTER TABLE "titles"
  ADD COLUMN "age_rating_source" "AgeRatingSource" NOT NULL DEFAULT 'AUTOMATIC',
  DROP COLUMN "provider_certifications";
