ALTER TABLE "media_asset_versions"
  ADD COLUMN "selection_revision" INTEGER,
  ADD COLUMN "dispatch_after" TIMESTAMP(3),
  ADD CONSTRAINT "media_dispatch_requires_selection"
    CHECK ("dispatch_after" IS NULL OR "selection_revision" IS NOT NULL);

CREATE UNIQUE INDEX "media_asset_versions_one_editorial_selection"
  ON "media_asset_versions" ("media_asset_id") WHERE "selection_revision" IS NOT NULL;

CREATE INDEX "media_asset_versions_dispatch_after_idx" ON "media_asset_versions" ("dispatch_after");
