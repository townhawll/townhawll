ALTER TABLE "media_asset_versions"
  ADD COLUMN "source_width" INTEGER,
  ADD COLUMN "source_height" INTEGER,
  ADD CONSTRAINT "media_source_dimensions_valid" CHECK (
    ("source_width" IS NULL AND "source_height" IS NULL)
    OR (COALESCE("source_width", 0) > 0 AND COALESCE("source_height", 0) > 0)
  );
