ALTER TABLE "library_entries" ADD COLUMN "status_since" TIMESTAMP(3);

-- Older rows have no status history. The last write is the conservative bound.
UPDATE "library_entries" SET "status_since" = "updated_at" WHERE "status" IS NOT NULL;

CREATE INDEX "library_entries_title_id_status_user_id_idx" ON "library_entries"("title_id", "status", "user_id");
DROP INDEX "library_entries_title_id_idx";
