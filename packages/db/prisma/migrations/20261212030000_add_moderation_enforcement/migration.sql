-- CreateEnum
CREATE TYPE "ModerationActionType" AS ENUM ('WARN', 'RESTRICT', 'BAN', 'HIDE_REVIEW', 'HIDE_COLLECTION');

-- AlterTable
ALTER TABLE "collections" ADD COLUMN     "moderation_hidden_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "moderation_hidden_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "moderation_actions" (
    "id" TEXT NOT NULL,
    "type" "ModerationActionType" NOT NULL,
    "actor_id" TEXT,
    "target_id" TEXT NOT NULL,
    "target_user_id" TEXT,
    "review_id" TEXT,
    "collection_id" TEXT,
    "report_id" TEXT,
    "reason" VARCHAR(500) NOT NULL,
    "internal_note" VARCHAR(1000),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "revoked_by_id" TEXT,
    "revoke_reason" VARCHAR(500),

    CONSTRAINT "moderation_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "moderation_actions_target_user_id_type_revoked_at_expires_a_idx" ON "moderation_actions"("target_user_id", "type", "revoked_at", "expires_at");

-- CreateIndex
CREATE INDEX "moderation_actions_type_target_id_revoked_at_idx" ON "moderation_actions"("type", "target_id", "revoked_at");

-- CreateIndex
CREATE INDEX "moderation_actions_review_id_idx" ON "moderation_actions"("review_id");

-- CreateIndex
CREATE INDEX "moderation_actions_collection_id_idx" ON "moderation_actions"("collection_id");

-- CreateIndex
CREATE INDEX "moderation_actions_report_id_idx" ON "moderation_actions"("report_id");

-- CreateIndex
CREATE INDEX "moderation_actions_actor_id_idx" ON "moderation_actions"("actor_id");

-- CreateIndex
CREATE INDEX "moderation_actions_revoked_by_id_idx" ON "moderation_actions"("revoked_by_id");

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "report_notes" (
    "id" TEXT NOT NULL,
    "report_id" TEXT NOT NULL,
    "author_id" TEXT,
    "text" VARCHAR(1000) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "report_notes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "report_notes_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "report_notes_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "report_notes_report_id_created_at_id_idx" ON "report_notes"("report_id", "created_at", "id");
CREATE INDEX "report_notes_author_id_idx" ON "report_notes"("author_id");

ALTER TABLE "moderation_actions"
    ADD CONSTRAINT "moderation_actions_target_check" CHECK (
        ("target_user_id" IS NULL OR ("type" IN ('WARN', 'RESTRICT', 'BAN') AND "target_user_id" = "target_id"))
        AND ("review_id" IS NULL OR ("type" = 'HIDE_REVIEW' AND "review_id" = "target_id"))
        AND ("collection_id" IS NULL OR ("type" = 'HIDE_COLLECTION' AND "collection_id" = "target_id"))
    ),
    ADD CONSTRAINT "moderation_actions_expiration_check" CHECK (
        ("type" <> 'RESTRICT' OR "expires_at" IS NOT NULL)
        AND ("expires_at" IS NULL OR ("type" IN ('RESTRICT', 'BAN') AND "expires_at" > "created_at"))
    ),
    ADD CONSTRAINT "moderation_actions_revocation_check" CHECK (
        ("revoked_at" IS NULL AND "revoke_reason" IS NULL AND "revoked_by_id" IS NULL)
        OR ("revoked_at" IS NOT NULL AND "revoke_reason" IS NOT NULL AND "type" <> 'WARN')
    );

CREATE UNIQUE INDEX "moderation_actions_active_hide_key" ON "moderation_actions"("type", "target_id")
WHERE "revoked_at" IS NULL AND "type" IN ('HIDE_REVIEW', 'HIDE_COLLECTION');
