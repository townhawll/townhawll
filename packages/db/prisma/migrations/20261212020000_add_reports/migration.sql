CREATE TYPE "ReportTargetType" AS ENUM ('PROFILE', 'REVIEW', 'COLLECTION', 'TITLE');
CREATE TYPE "ReportReason" AS ENUM ('SPAM', 'HARASSMENT', 'HATE_SPEECH', 'INAPPROPRIATE', 'UNMARKED_SPOILERS', 'IMPERSONATION', 'INCORRECT_INFORMATION', 'OTHER');
CREATE TYPE "ReportStatus" AS ENUM ('PENDING', 'IN_REVIEW', 'RESOLVED', 'DISMISSED');

CREATE TABLE "reports" (
    "id" TEXT NOT NULL,
    "reporter_id" TEXT,
    "target_type" "ReportTargetType" NOT NULL,
    "target_id" TEXT NOT NULL,
    "target_user_id" TEXT,
    "review_id" TEXT,
    "collection_id" TEXT,
    "title_id" TEXT,
    "reason" "ReportReason" NOT NULL,
    "explanation" VARCHAR(1000),
    "status" "ReportStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "resolved_at" TIMESTAMP(3),
    "resolved_by_id" TEXT,
    "resolution_note" VARCHAR(1000),

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reports_target_reference_check" CHECK (
        ("target_user_id" IS NULL OR ("target_type" = 'PROFILE' AND "target_user_id" = "target_id"))
        AND ("review_id" IS NULL OR ("target_type" = 'REVIEW' AND "review_id" = "target_id"))
        AND ("collection_id" IS NULL OR ("target_type" = 'COLLECTION' AND "collection_id" = "target_id"))
        AND ("title_id" IS NULL OR ("target_type" = 'TITLE' AND "title_id" = "target_id"))
    ),
    CONSTRAINT "reports_other_explanation_check" CHECK (
        "reason" <> 'OTHER' OR NULLIF(BTRIM("explanation"), '') IS NOT NULL
    ),
    CONSTRAINT "reports_resolution_check" CHECK (
        ("status" IN ('RESOLVED', 'DISMISSED')) = ("resolved_at" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "reports_active_reporter_target_key"
ON "reports"("reporter_id", "target_type", "target_id")
WHERE "status" IN ('PENDING', 'IN_REVIEW');

CREATE INDEX "reports_status_created_at_id_idx" ON "reports"("status", "created_at", "id");
CREATE INDEX "reports_target_type_target_id_status_idx" ON "reports"("target_type", "target_id", "status");
CREATE INDEX "reports_reason_status_idx" ON "reports"("reason", "status");
CREATE INDEX "reports_reporter_id_idx" ON "reports"("reporter_id");
CREATE INDEX "reports_target_user_id_idx" ON "reports"("target_user_id");
CREATE INDEX "reports_review_id_idx" ON "reports"("review_id");
CREATE INDEX "reports_collection_id_idx" ON "reports"("collection_id");
CREATE INDEX "reports_title_id_idx" ON "reports"("title_id");
CREATE INDEX "reports_resolved_by_id_idx" ON "reports"("resolved_by_id");

ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "titles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
