-- Rename only TownHawll's derived display bucket. Original provider
-- certifications, provenance and immutable editorial source JSON remain intact.
UPDATE "titles"
SET "normalized_age_rating" = '3+'
WHERE "normalized_age_rating" = 'All ages';
