CREATE TYPE "CollectionVisibility" AS ENUM ('PUBLIC', 'PRIVATE', 'UNLISTED');

CREATE TABLE "collections" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "slug" UUID NOT NULL,
    "description" VARCHAR(2000),
    "visibility" "CollectionVisibility" NOT NULL DEFAULT 'PRIVATE',
    "cover_object_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "collections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "collections_name_check" CHECK ("name" <> '' AND "name" = btrim("name"))
);

CREATE TABLE "collection_items" (
    "collection_id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_items_pkey" PRIMARY KEY ("collection_id", "title_id"),
    CONSTRAINT "collection_items_position_check" CHECK ("position" >= 0 AND "position" < 200)
);

CREATE UNIQUE INDEX "collections_slug_key" ON "collections"("slug");
CREATE INDEX "collections_owner_id_deleted_at_updated_at_id_idx" ON "collections"("owner_id", "deleted_at", "updated_at" DESC, "id");
CREATE INDEX "collections_visibility_deleted_at_updated_at_id_idx" ON "collections"("visibility", "deleted_at", "updated_at" DESC, "id");
CREATE UNIQUE INDEX "collection_items_collection_id_position_key" ON "collection_items"("collection_id", "position");
CREATE INDEX "collection_items_title_id_idx" ON "collection_items"("title_id");

ALTER TABLE "collections" ADD CONSTRAINT "collections_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
