CREATE TABLE "collection_likes" (
    "user_id" TEXT NOT NULL,
    "collection_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "collection_likes_pkey" PRIMARY KEY ("user_id", "collection_id")
);

CREATE TABLE "collection_bookmarks" (
    "user_id" TEXT NOT NULL,
    "collection_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "collection_bookmarks_pkey" PRIMARY KEY ("user_id", "collection_id")
);

CREATE INDEX "collection_likes_collection_id_idx" ON "collection_likes"("collection_id");
CREATE INDEX "collections_visibility_deleted_at_created_at_id_idx" ON "collections"("visibility", "deleted_at", "created_at" DESC, "id");
CREATE INDEX "collection_bookmarks_user_id_created_at_collection_id_idx" ON "collection_bookmarks"("user_id", "created_at" DESC, "collection_id");
CREATE INDEX "collection_bookmarks_collection_id_idx" ON "collection_bookmarks"("collection_id");

ALTER TABLE "collection_likes" ADD CONSTRAINT "collection_likes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection_likes" ADD CONSTRAINT "collection_likes_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection_bookmarks" ADD CONSTRAINT "collection_bookmarks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection_bookmarks" ADD CONSTRAINT "collection_bookmarks_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
