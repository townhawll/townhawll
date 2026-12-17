BEGIN;

-- CreateEnum
CREATE TYPE "GameVersionKind" AS ENUM ('TECHNICAL', 'REMASTER', 'ENHANCED');

-- CreateEnum
CREATE TYPE "GameAddOnKind" AS ENUM ('DLC', 'SMALL_EXPANSION', 'BONUS_CONTENT');

-- CreateEnum
CREATE TYPE "CatalogueImportDestination" AS ENUM ('TITLE', 'GAME_VERSION', 'GAME_EDITION', 'GAME_ADD_ON');

-- AlterTable
ALTER TABLE "game_platforms" ADD COLUMN     "version_id" TEXT,
ALTER COLUMN "title_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "title_provider_mappings" ADD COLUMN     "game_add_on_id" TEXT,
ADD COLUMN     "game_edition_id" TEXT,
ADD COLUMN     "game_version_id" TEXT,
ALTER COLUMN "title_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "game_system_requirements" ADD COLUMN     "version_id" TEXT,
ALTER COLUMN "title_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "editorial_import_drafts" ADD COLUMN     "destination" "CatalogueImportDestination" NOT NULL DEFAULT 'TITLE',
ADD COLUMN     "imported_game_add_on_id" TEXT,
ADD COLUMN     "imported_game_edition_id" TEXT,
ADD COLUMN     "imported_game_version_id" TEXT,
ADD COLUMN     "parent_title_id" TEXT;

-- AlterTable
ALTER TABLE "catalogue_import_operations" ADD COLUMN     "destination" "CatalogueImportDestination" NOT NULL DEFAULT 'TITLE',
ADD COLUMN     "parent_title_id" TEXT,
ADD COLUMN     "result_game_add_on_id" TEXT,
ADD COLUMN     "result_game_edition_id" TEXT,
ADD COLUMN     "result_game_version_id" TEXT;

-- CreateTable
CREATE TABLE "game_versions" (
    "id" TEXT NOT NULL,
    "parent_title_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "GameVersionKind" NOT NULL,
    "description" TEXT,
    "release_date" DATE,
    "partial_release_date" JSONB,
    "publication_status" "PublicationStatus" NOT NULL DEFAULT 'DRAFT',
    "review_status" "ReviewStatus" NOT NULL DEFAULT 'NEEDS_REVIEW',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "game_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_editions" (
    "id" TEXT NOT NULL,
    "parent_title_id" TEXT NOT NULL,
    "version_id" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "release_date" DATE,
    "partial_release_date" JSONB,
    "publication_status" "PublicationStatus" NOT NULL DEFAULT 'DRAFT',
    "review_status" "ReviewStatus" NOT NULL DEFAULT 'NEEDS_REVIEW',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "game_editions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_add_ons" (
    "id" TEXT NOT NULL,
    "parent_title_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "GameAddOnKind" NOT NULL,
    "description" TEXT,
    "release_date" DATE,
    "partial_release_date" JSONB,
    "publication_status" "PublicationStatus" NOT NULL DEFAULT 'DRAFT',
    "review_status" "ReviewStatus" NOT NULL DEFAULT 'NEEDS_REVIEW',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "game_add_ons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "edition_expansions" (
    "edition_id" TEXT NOT NULL,
    "expansion_title_id" TEXT NOT NULL,

    CONSTRAINT "edition_expansions_pkey" PRIMARY KEY ("edition_id","expansion_title_id")
);

-- CreateTable
CREATE TABLE "edition_add_ons" (
    "edition_id" TEXT NOT NULL,
    "add_on_id" TEXT NOT NULL,
    "parent_title_id" TEXT NOT NULL,

    CONSTRAINT "edition_add_ons_pkey" PRIMARY KEY ("edition_id","add_on_id")
);

-- CreateTable
CREATE TABLE "game_edition_platforms" (
    "edition_id" TEXT NOT NULL,
    "platform_id" TEXT NOT NULL,

    CONSTRAINT "game_edition_platforms_pkey" PRIMARY KEY ("edition_id","platform_id")
);

-- CreateIndex
CREATE INDEX "game_versions_parent_title_id_publication_status_review_sta_idx" ON "game_versions"("parent_title_id", "publication_status", "review_status", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "game_versions_id_parent_title_id_key" ON "game_versions"("id", "parent_title_id");

-- CreateIndex
CREATE INDEX "game_editions_parent_title_id_publication_status_review_sta_idx" ON "game_editions"("parent_title_id", "publication_status", "review_status", "deleted_at");

-- CreateIndex
CREATE INDEX "game_editions_version_id_parent_title_id_idx" ON "game_editions"("version_id", "parent_title_id");

-- CreateIndex
CREATE UNIQUE INDEX "game_editions_id_parent_title_id_key" ON "game_editions"("id", "parent_title_id");

-- CreateIndex
CREATE INDEX "game_add_ons_parent_title_id_publication_status_review_stat_idx" ON "game_add_ons"("parent_title_id", "publication_status", "review_status", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "game_add_ons_id_parent_title_id_key" ON "game_add_ons"("id", "parent_title_id");

-- CreateIndex
CREATE INDEX "edition_expansions_expansion_title_id_idx" ON "edition_expansions"("expansion_title_id");

-- CreateIndex
CREATE INDEX "edition_add_ons_add_on_id_parent_title_id_idx" ON "edition_add_ons"("add_on_id", "parent_title_id");

-- CreateIndex
CREATE INDEX "game_edition_platforms_platform_id_idx" ON "game_edition_platforms"("platform_id");

-- CreateIndex
CREATE INDEX "game_platforms_platform_id_version_id_idx" ON "game_platforms"("platform_id", "version_id");

-- CreateIndex
CREATE UNIQUE INDEX "game_platforms_version_id_platform_id_key" ON "game_platforms"("version_id", "platform_id");

-- CreateIndex
CREATE INDEX "title_provider_mappings_game_version_id_idx" ON "title_provider_mappings"("game_version_id");

-- CreateIndex
CREATE INDEX "title_provider_mappings_game_edition_id_idx" ON "title_provider_mappings"("game_edition_id");

-- CreateIndex
CREATE INDEX "title_provider_mappings_game_add_on_id_idx" ON "title_provider_mappings"("game_add_on_id");

-- CreateIndex
CREATE UNIQUE INDEX "game_system_requirements_version_id_platform_tier_key" ON "game_system_requirements"("version_id", "platform", "tier");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_import_drafts_imported_game_version_id_key" ON "editorial_import_drafts"("imported_game_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_import_drafts_imported_game_edition_id_key" ON "editorial_import_drafts"("imported_game_edition_id");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_import_drafts_imported_game_add_on_id_key" ON "editorial_import_drafts"("imported_game_add_on_id");

-- CreateIndex
CREATE INDEX "editorial_import_drafts_parent_title_id_idx" ON "editorial_import_drafts"("parent_title_id");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_import_drafts_imported_game_version_id_parent_tit_key" ON "editorial_import_drafts"("imported_game_version_id", "parent_title_id");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_import_drafts_imported_game_edition_id_parent_tit_key" ON "editorial_import_drafts"("imported_game_edition_id", "parent_title_id");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_import_drafts_imported_game_add_on_id_parent_titl_key" ON "editorial_import_drafts"("imported_game_add_on_id", "parent_title_id");

-- CreateIndex
CREATE INDEX "catalogue_import_operations_result_game_version_id_parent_t_idx" ON "catalogue_import_operations"("result_game_version_id", "parent_title_id");

-- CreateIndex
CREATE INDEX "catalogue_import_operations_result_game_edition_id_parent_t_idx" ON "catalogue_import_operations"("result_game_edition_id", "parent_title_id");

-- CreateIndex
CREATE INDEX "catalogue_import_operations_result_game_add_on_id_parent_ti_idx" ON "catalogue_import_operations"("result_game_add_on_id", "parent_title_id");

-- CreateIndex
CREATE INDEX "catalogue_import_operations_parent_title_id_idx" ON "catalogue_import_operations"("parent_title_id");

-- AddForeignKey
ALTER TABLE "game_versions" ADD CONSTRAINT "game_versions_parent_title_id_fkey" FOREIGN KEY ("parent_title_id") REFERENCES "game_metadata"("title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_editions" ADD CONSTRAINT "game_editions_parent_title_id_fkey" FOREIGN KEY ("parent_title_id") REFERENCES "game_metadata"("title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_editions" ADD CONSTRAINT "game_editions_version_id_parent_title_id_fkey" FOREIGN KEY ("version_id", "parent_title_id") REFERENCES "game_versions"("id", "parent_title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_add_ons" ADD CONSTRAINT "game_add_ons_parent_title_id_fkey" FOREIGN KEY ("parent_title_id") REFERENCES "game_metadata"("title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edition_expansions" ADD CONSTRAINT "edition_expansions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "game_editions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edition_expansions" ADD CONSTRAINT "edition_expansions_expansion_title_id_fkey" FOREIGN KEY ("expansion_title_id") REFERENCES "titles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edition_add_ons" ADD CONSTRAINT "edition_add_ons_edition_id_parent_title_id_fkey" FOREIGN KEY ("edition_id", "parent_title_id") REFERENCES "game_editions"("id", "parent_title_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edition_add_ons" ADD CONSTRAINT "edition_add_ons_add_on_id_parent_title_id_fkey" FOREIGN KEY ("add_on_id", "parent_title_id") REFERENCES "game_add_ons"("id", "parent_title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_edition_platforms" ADD CONSTRAINT "game_edition_platforms_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "game_editions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_edition_platforms" ADD CONSTRAINT "game_edition_platforms_platform_id_fkey" FOREIGN KEY ("platform_id") REFERENCES "platforms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_platforms" ADD CONSTRAINT "game_platforms_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "game_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_provider_mappings" ADD CONSTRAINT "title_provider_mappings_game_version_id_fkey" FOREIGN KEY ("game_version_id") REFERENCES "game_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_provider_mappings" ADD CONSTRAINT "title_provider_mappings_game_edition_id_fkey" FOREIGN KEY ("game_edition_id") REFERENCES "game_editions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "title_provider_mappings" ADD CONSTRAINT "title_provider_mappings_game_add_on_id_fkey" FOREIGN KEY ("game_add_on_id") REFERENCES "game_add_ons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_system_requirements" ADD CONSTRAINT "game_system_requirements_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "game_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_import_drafts" ADD CONSTRAINT "editorial_import_drafts_parent_title_id_fkey" FOREIGN KEY ("parent_title_id") REFERENCES "game_metadata"("title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_import_drafts" ADD CONSTRAINT "editorial_import_drafts_imported_game_version_id_parent_ti_fkey" FOREIGN KEY ("imported_game_version_id", "parent_title_id") REFERENCES "game_versions"("id", "parent_title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_import_drafts" ADD CONSTRAINT "editorial_import_drafts_imported_game_edition_id_parent_ti_fkey" FOREIGN KEY ("imported_game_edition_id", "parent_title_id") REFERENCES "game_editions"("id", "parent_title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_import_drafts" ADD CONSTRAINT "editorial_import_drafts_imported_game_add_on_id_parent_tit_fkey" FOREIGN KEY ("imported_game_add_on_id", "parent_title_id") REFERENCES "game_add_ons"("id", "parent_title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_import_operations" ADD CONSTRAINT "catalogue_import_operations_parent_title_id_fkey" FOREIGN KEY ("parent_title_id") REFERENCES "game_metadata"("title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_import_operations" ADD CONSTRAINT "catalogue_import_operations_result_game_version_id_parent__fkey" FOREIGN KEY ("result_game_version_id", "parent_title_id") REFERENCES "game_versions"("id", "parent_title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_import_operations" ADD CONSTRAINT "catalogue_import_operations_result_game_edition_id_parent__fkey" FOREIGN KEY ("result_game_edition_id", "parent_title_id") REFERENCES "game_editions"("id", "parent_title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_import_operations" ADD CONSTRAINT "catalogue_import_operations_result_game_add_on_id_parent_t_fkey" FOREIGN KEY ("result_game_add_on_id", "parent_title_id") REFERENCES "game_add_ons"("id", "parent_title_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing mappings and release rows retain their title owners. Existing
-- imports use the TITLE default and keep their original result references.
ALTER TABLE title_provider_mappings ADD CONSTRAINT title_provider_mapping_one_owner
    CHECK (num_nonnulls(title_id, game_version_id, game_edition_id, game_add_on_id) = 1);
ALTER TABLE game_platforms ADD CONSTRAINT game_platform_one_owner
    CHECK (num_nonnulls(title_id, version_id) = 1);
ALTER TABLE game_system_requirements ADD CONSTRAINT game_requirement_one_owner
    CHECK (num_nonnulls(title_id, version_id) = 1);

-- Child releases use the same DATE plus partial JSON representation as titles.
ALTER TABLE game_versions
    ADD CONSTRAINT game_versions_release_precision CHECK (
        num_nonnulls(release_date, partial_release_date) <= 1 AND
        (partial_release_date IS NULL OR COALESCE(
            jsonb_typeof(partial_release_date) = 'object' AND
            partial_release_date->>'precision' IN ('MONTH', 'QUARTER', 'YEAR'), false))
    ),
    ADD CONSTRAINT game_versions_publication_requires_approval
        CHECK (publication_status <> 'PUBLISHED' OR review_status = 'APPROVED');
ALTER TABLE game_editions
    ADD CONSTRAINT game_editions_release_precision CHECK (
        num_nonnulls(release_date, partial_release_date) <= 1 AND
        (partial_release_date IS NULL OR COALESCE(
            jsonb_typeof(partial_release_date) = 'object' AND
            partial_release_date->>'precision' IN ('MONTH', 'QUARTER', 'YEAR'), false))
    ),
    ADD CONSTRAINT game_editions_publication_requires_approval
        CHECK (publication_status <> 'PUBLISHED' OR review_status = 'APPROVED');
ALTER TABLE game_add_ons
    ADD CONSTRAINT game_add_ons_release_precision CHECK (
        num_nonnulls(release_date, partial_release_date) <= 1 AND
        (partial_release_date IS NULL OR COALESCE(
            jsonb_typeof(partial_release_date) = 'object' AND
            partial_release_date->>'precision' IN ('MONTH', 'QUARTER', 'YEAR'), false))
    ),
    ADD CONSTRAINT game_add_ons_publication_requires_approval
        CHECK (publication_status <> 'PUBLISHED' OR review_status = 'APPROVED');

ALTER TABLE editorial_import_drafts
    ADD CONSTRAINT editorial_draft_destination_parent CHECK (
        (destination = 'TITLE' AND parent_title_id IS NULL) OR
        (destination <> 'TITLE' AND title_type = 'GAME' AND parent_title_id IS NOT NULL)
    ),
    ADD CONSTRAINT editorial_draft_result_matches_destination CHECK (
        num_nonnulls(imported_title_id, imported_game_version_id, imported_game_edition_id, imported_game_add_on_id) <= 1 AND
        (imported_title_id IS NULL OR destination = 'TITLE') AND
        (imported_game_version_id IS NULL OR destination = 'GAME_VERSION') AND
        (imported_game_edition_id IS NULL OR destination = 'GAME_EDITION') AND
        (imported_game_add_on_id IS NULL OR destination = 'GAME_ADD_ON')
    );

ALTER TABLE catalogue_import_operations
    ADD CONSTRAINT catalogue_import_destination_parent CHECK (
        (destination = 'TITLE' AND parent_title_id IS NULL) OR
        (destination <> 'TITLE' AND title_type = 'GAME' AND parent_title_id IS NOT NULL)
    ),
    ADD CONSTRAINT catalogue_import_result_matches_destination CHECK (
        num_nonnulls(result_title_id, result_game_version_id, result_game_edition_id, result_game_add_on_id) <= 1 AND
        (result_title_id IS NULL OR destination = 'TITLE') AND
        (result_game_version_id IS NULL OR destination = 'GAME_VERSION') AND
        (result_game_edition_id IS NULL OR destination = 'GAME_EDITION') AND
        (result_game_add_on_id IS NULL OR destination = 'GAME_ADD_ON')
    );

ALTER TABLE editorial_import_drafts DROP CONSTRAINT editorial_import_requires_review;
ALTER TABLE editorial_import_drafts ADD CONSTRAINT editorial_import_requires_review
    CHECK (num_nonnulls(imported_title_id, imported_game_version_id, imported_game_edition_id, imported_game_add_on_id) = 0 OR status = 'READY');

CREATE OR REPLACE FUNCTION enforce_editorial_draft_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.creator_id, NEW.provider, NEW.provider_entity, NEW.provider_external_id, NEW.title_type, NEW.destination, NEW.parent_title_id, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.creator_id, OLD.provider, OLD.provider_entity, OLD.provider_external_id, OLD.title_type, OLD.destination, OLD.parent_title_id, OLD.created_at)
    OR NEW.revision <> OLD.revision + 1 OR OLD.status = 'DISCARDED'
    OR (NEW.status <> 'DISCARDED' AND (NEW.data->'source' IS DISTINCT FROM OLD.data->'source' OR NEW.data->'gameSupplement' IS DISTINCT FROM OLD.data->'gameSupplement')) THEN
    RAISE EXCEPTION 'Invalid editorial draft identity, revision or terminal transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION preserve_imported_editorial_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF num_nonnulls(OLD.imported_title_id, OLD.imported_game_version_id, OLD.imported_game_edition_id, OLD.imported_game_add_on_id) > 0 THEN
        RAISE EXCEPTION 'An imported editorial draft is immutable' USING ERRCODE = '23514';
    END IF;
    IF num_nonnulls(NEW.imported_title_id, NEW.imported_game_version_id, NEW.imported_game_edition_id, NEW.imported_game_add_on_id) > 0 AND OLD.status <> 'READY' THEN
        RAISE EXCEPTION 'Only a previously reviewed draft can be imported' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

ALTER TABLE catalogue_import_operations DROP CONSTRAINT catalogue_import_state_check;
ALTER TABLE catalogue_import_operations ADD CONSTRAINT catalogue_import_state_check CHECK (
    (status = 'PENDING' AND started_at IS NULL AND completed_at IS NULL AND num_nonnulls(result_title_id, result_game_version_id, result_game_edition_id, result_game_add_on_id) = 0 AND failure_code IS NULL AND NOT failure_retryable) OR
    (status = 'RUNNING' AND started_at IS NOT NULL AND completed_at IS NULL AND num_nonnulls(result_title_id, result_game_version_id, result_game_edition_id, result_game_add_on_id) = 0 AND attempt_count > 0 AND failure_code IS NULL AND NOT failure_retryable) OR
    (status = 'SUCCEEDED' AND started_at IS NOT NULL AND completed_at IS NOT NULL AND num_nonnulls(result_title_id, result_game_version_id, result_game_edition_id, result_game_add_on_id) = 1 AND attempt_count > 0 AND failure_code IS NULL AND NOT failure_retryable) OR
    (status = 'FAILED' AND started_at IS NOT NULL AND completed_at IS NOT NULL AND num_nonnulls(result_title_id, result_game_version_id, result_game_edition_id, result_game_add_on_id) = 0 AND attempt_count > 0 AND
        failure_code IS NOT NULL AND failure_code IN ('VALIDATION_FAILED', 'EXACT_DUPLICATE', 'PROVIDER_UNAVAILABLE', 'DATABASE_UNAVAILABLE') AND
        failure_retryable = (failure_code IN ('PROVIDER_UNAVAILABLE', 'DATABASE_UNAVAILABLE'))) OR
    (status = 'CANCELLED' AND completed_at IS NOT NULL AND num_nonnulls(result_title_id, result_game_version_id, result_game_edition_id, result_game_add_on_id) = 0 AND failure_code IS NULL AND NOT failure_retryable)
);

CREATE OR REPLACE FUNCTION enforce_catalogue_import_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.attempt_count <> 0 THEN
            RAISE EXCEPTION 'Import operations must begin pending with no attempts' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF ROW(NEW.id, NEW.type, NEW.actor_id, NEW.provider, NEW.provider_entity, NEW.provider_external_id,
           NEW.title_type, NEW.destination, NEW.parent_title_id, NEW.idempotency_key, NEW.request_hash, NEW.created_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.type, OLD.actor_id, OLD.provider, OLD.provider_entity, OLD.provider_external_id,
           OLD.title_type, OLD.destination, OLD.parent_title_id, OLD.idempotency_key, OLD.request_hash, OLD.created_at) THEN
        RAISE EXCEPTION 'Import identity and request scope are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.version <> OLD.version + 1 OR NOT (
        (OLD.status = 'PENDING' AND NEW.status IN ('RUNNING', 'CANCELLED')) OR
        (OLD.status = 'RUNNING' AND NEW.status IN ('SUCCEEDED', 'FAILED', 'CANCELLED')) OR
        (OLD.status = 'FAILED' AND (NEW.status = 'CANCELLED' OR (NEW.status = 'PENDING' AND OLD.failure_retryable)))
    ) THEN
        RAISE EXCEPTION 'Invalid import lifecycle transition or version' USING ERRCODE = '23514';
    END IF;
    IF NEW.attempt_count <> OLD.attempt_count + (CASE WHEN NEW.status = 'RUNNING' THEN 1 ELSE 0 END) OR
       (NEW.status NOT IN ('RUNNING', 'PENDING') AND NEW.started_at IS DISTINCT FROM OLD.started_at) THEN
        RAISE EXCEPTION 'Invalid import attempt tracking' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'SUCCEEDED' THEN
        IF NEW.destination = 'TITLE' THEN
            PERFORM 1 FROM titles t JOIN title_provider_mappings m ON m.title_id = t.id
            WHERE t.id = NEW.result_title_id AND t.type = NEW.title_type AND
                  m.provider = NEW.provider AND m.provider_id = NEW.provider_entity || ':' || NEW.provider_external_id
            FOR SHARE OF t, m;
        ELSE
            PERFORM 1 FROM title_provider_mappings m
            WHERE m.provider = NEW.provider AND m.provider_id = NEW.provider_entity || ':' || NEW.provider_external_id
              AND (m.game_version_id = NEW.result_game_version_id OR
                   m.game_edition_id = NEW.result_game_edition_id OR
                   m.game_add_on_id = NEW.result_game_add_on_id)
            FOR SHARE OF m;
        END IF;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Successful import must resolve to a matching catalogue identity and provider mapping' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

COMMIT;
