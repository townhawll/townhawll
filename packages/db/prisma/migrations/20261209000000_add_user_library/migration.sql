CREATE TYPE "LibraryStatus" AS ENUM (
    'PLAYING', 'COMPLETED', 'WANT_TO_PLAY', 'ABANDONED', 'INTERESTED_IN', 'WATCHED'
);

CREATE TABLE "library_entries" (
    "user_id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "status" "LibraryStatus",
    "owned" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "library_entries_pkey" PRIMARY KEY ("user_id", "title_id"),
    CONSTRAINT "library_entries_has_state" CHECK ("status" IS NOT NULL OR "owned"),
    CONSTRAINT "library_entries_owned_status_check"
        CHECK (NOT "owned" OR "status" NOT IN ('INTERESTED_IN', 'WATCHED')),
    CONSTRAINT "library_entries_user_id_fkey" FOREIGN KEY ("user_id")
        REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "library_entries_title_id_fkey" FOREIGN KEY ("title_id")
        REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "library_entries_user_id_updated_at_title_id_idx"
    ON "library_entries"("user_id", "updated_at" DESC, "title_id");

CREATE INDEX "library_entries_title_id_idx" ON "library_entries"("title_id");
