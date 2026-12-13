CREATE TYPE "NotificationType" AS ENUM ('NEW_FOLLOWER', 'REVIEW_LIKED', 'COLLECTION_LIKED', 'TITLE_RELEASED', 'ACCOUNT_WARNING', 'ACCOUNT_RESTRICTED', 'ACCOUNT_BANNED', 'ENFORCEMENT_REVOKED', 'CONTENT_HIDDEN', 'CONTENT_RESTORED', 'REPORT_RESOLVED');

CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "actor_id" TEXT,
    "type" "NotificationType" NOT NULL,
    "title_id" TEXT,
    "review_id" TEXT,
    "collection_id" TEXT,
    "moderation_action_id" TEXT,
    "report_id" TEXT,
    "deduplication_key" CHAR(64),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMP(3),
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notifications_actor_scope" CHECK (
        "actor_id" IS NULL OR (
            "type" IN ('NEW_FOLLOWER', 'REVIEW_LIKED', 'COLLECTION_LIKED')
            AND "actor_id" <> "recipient_id"
        )
    ),
    CONSTRAINT "notifications_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "notifications_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "notifications_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "notifications_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "notifications_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "notifications_moderation_action_id_fkey" FOREIGN KEY ("moderation_action_id") REFERENCES "moderation_actions"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "notifications_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "notifications_recipient_id_deduplication_key_key" ON "notifications"("recipient_id", "deduplication_key");
CREATE INDEX "notifications_recipient_id_created_at_id_idx" ON "notifications"("recipient_id", "created_at" DESC, "id" DESC);
CREATE INDEX "notifications_recipient_id_read_at_created_at_idx" ON "notifications"("recipient_id", "read_at", "created_at");
CREATE INDEX "notifications_created_at_id_idx" ON "notifications"("created_at", "id");
CREATE INDEX "notifications_actor_id_idx" ON "notifications"("actor_id");
CREATE INDEX "notifications_title_id_idx" ON "notifications"("title_id");
CREATE INDEX "notifications_review_id_idx" ON "notifications"("review_id");
CREATE INDEX "notifications_collection_id_idx" ON "notifications"("collection_id");
CREATE INDEX "notifications_moderation_action_id_idx" ON "notifications"("moderation_action_id");
CREATE INDEX "notifications_report_id_idx" ON "notifications"("report_id");

CREATE TABLE "notification_deliveries" (
    "recipient_id" TEXT NOT NULL,
    "key" CHAR(64) NOT NULL,
    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("recipient_id", "key"),
    CONSTRAINT "notification_deliveries_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
