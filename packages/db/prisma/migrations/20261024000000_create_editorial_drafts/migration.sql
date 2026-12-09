CREATE TYPE "EditorialDraftStatus" AS ENUM ('WORKING', 'READY', 'DISCARDED');
CREATE TABLE "editorial_import_drafts" (
  "id" UUID NOT NULL,
  "creator_id" TEXT NOT NULL,
  "last_editor_id" TEXT NOT NULL,
  "provider" VARCHAR(32) NOT NULL,
  "provider_entity" VARCHAR(32) NOT NULL,
  "provider_external_id" VARCHAR(128) NOT NULL,
  "title_type" "TitleType" NOT NULL,
  "status" "EditorialDraftStatus" NOT NULL DEFAULT 'WORKING',
  "revision" INTEGER NOT NULL DEFAULT 0,
  "current_step" INTEGER NOT NULL DEFAULT 1,
  "data" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "discarded_at" TIMESTAMP(3),
  CONSTRAINT "editorial_import_drafts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "editorial_import_drafts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "editorial_import_drafts_last_editor_id_fkey" FOREIGN KEY ("last_editor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "editorial_draft_shape_check" CHECK (
    revision >= 0 AND current_step BETWEEN 1 AND 7 AND
    jsonb_typeof(data) = 'object' AND data->>'version' = '1' AND
    octet_length(data::text) <= 10485760 AND
    ((status = 'DISCARDED' AND discarded_at IS NOT NULL AND data = '{"version":1,"discarded":true}'::jsonb) OR
     (status <> 'DISCARDED' AND discarded_at IS NULL AND jsonb_typeof(data->'source') = 'object' AND jsonb_typeof(data->'edits') = 'object' AND
       COALESCE(data #>> '{source,title,identity,provider}', '') = provider AND
       COALESCE(data #>> '{source,title,identity,entity}', '') = provider_entity AND
       COALESCE(data #>> '{source,title,identity,id}', '') = provider_external_id AND
       COALESCE(data #>> '{source,title,type}', '') = title_type::text)) AND
    ((title_type = 'MOVIE' AND provider = 'TMDB' AND provider_entity = 'movie') OR
     (title_type = 'SERIES' AND provider = 'TMDB' AND provider_entity = 'series') OR
     (title_type = 'GAME' AND provider = 'IGDB' AND provider_entity = 'game')) AND
    provider_external_id ~ '^[1-9][0-9]{0,9}$'
  )
);
CREATE UNIQUE INDEX "editorial_drafts_active_source_key" ON "editorial_import_drafts" (provider, provider_entity, provider_external_id) WHERE status <> 'DISCARDED';
CREATE INDEX "editorial_import_drafts_creator_id_status_updated_at_idx" ON "editorial_import_drafts" (creator_id, status, updated_at);
CREATE INDEX "editorial_import_drafts_last_editor_id_idx" ON "editorial_import_drafts" (last_editor_id);
CREATE FUNCTION enforce_editorial_draft_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.creator_id, NEW.provider, NEW.provider_entity, NEW.provider_external_id, NEW.title_type, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.creator_id, OLD.provider, OLD.provider_entity, OLD.provider_external_id, OLD.title_type, OLD.created_at)
    OR NEW.revision <> OLD.revision + 1 OR OLD.status = 'DISCARDED'
    OR (NEW.status <> 'DISCARDED' AND (NEW.data->'source' IS DISTINCT FROM OLD.data->'source' OR NEW.data->'gameSupplement' IS DISTINCT FROM OLD.data->'gameSupplement')) THEN
    RAISE EXCEPTION 'Invalid editorial draft identity, revision or terminal transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER editorial_draft_revision BEFORE UPDATE ON editorial_import_drafts FOR EACH ROW EXECUTE FUNCTION enforce_editorial_draft_revision();
