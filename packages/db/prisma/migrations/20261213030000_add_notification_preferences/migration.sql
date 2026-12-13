ALTER TABLE "users"
    ADD COLUMN "notify_new_followers" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "notify_review_likes" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "notify_collection_likes" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "notify_title_releases" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "notify_report_updates" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "title_release_alerts_resumed_at" TIMESTAMP(3);
