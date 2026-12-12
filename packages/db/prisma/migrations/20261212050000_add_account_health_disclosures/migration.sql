ALTER TABLE "moderation_actions"
    ADD COLUMN "affected_user_id" TEXT,
    ADD COLUMN "user_facing_reason" VARCHAR(500),
    ADD CONSTRAINT "moderation_actions_affected_user_id_fkey" FOREIGN KEY ("affected_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "moderation_actions" AS action
SET "affected_user_id" = review."user_id"
FROM "reviews" AS review
WHERE action."review_id" = review."id";

UPDATE "moderation_actions" AS action
SET "affected_user_id" = collection."owner_id"
FROM "collections" AS collection
WHERE action."collection_id" = collection."id";

CREATE INDEX "moderation_actions_affected_user_id_created_at_id_idx" ON "moderation_actions"("affected_user_id", "created_at", "id");
