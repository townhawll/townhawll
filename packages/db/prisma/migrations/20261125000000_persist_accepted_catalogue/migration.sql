ALTER TYPE "MediaSourceType" ADD VALUE 'SCREENSHOT';
ALTER TABLE "titles" ADD COLUMN "partial_release_date" JSONB;
ALTER TABLE "game_platforms" ADD COLUMN "partial_release_date" JSONB;
ALTER TABLE "credits" ADD COLUMN "featured_order" INTEGER CHECK ("featured_order" >= 0);
ALTER TABLE "video_assets" ADD COLUMN "is_primary" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_primary_selected" CHECK (NOT "is_primary" OR "selected");
CREATE UNIQUE INDEX "video_assets_one_primary_per_title" ON "video_assets" ("title_id") WHERE "is_primary";
ALTER TABLE "editorial_import_drafts" ADD COLUMN "imported_title_id" TEXT;
CREATE UNIQUE INDEX "editorial_import_drafts_imported_title_id_key" ON "editorial_import_drafts" ("imported_title_id");
ALTER TABLE "editorial_import_drafts" ADD CONSTRAINT "editorial_import_drafts_imported_title_id_fkey"
  FOREIGN KEY ("imported_title_id") REFERENCES "titles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "editorial_import_drafts" ADD CONSTRAINT "editorial_import_requires_review"
  CHECK ("imported_title_id" IS NULL OR "status" = 'READY');

CREATE FUNCTION preserve_imported_editorial_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.imported_title_id IS NOT NULL THEN
    RAISE EXCEPTION 'An imported editorial draft is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.imported_title_id IS NOT NULL AND OLD.status <> 'READY' THEN
    RAISE EXCEPTION 'Only a previously reviewed draft can be imported' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER editorial_import_is_terminal BEFORE UPDATE ON "editorial_import_drafts"
  FOR EACH ROW EXECUTE FUNCTION preserve_imported_editorial_draft();
