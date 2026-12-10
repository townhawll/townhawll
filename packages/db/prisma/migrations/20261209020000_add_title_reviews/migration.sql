CREATE TABLE "reviews" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "spoiler" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reviews_text_not_blank" CHECK ("text" ~ '[^[:space:]]'),
    CONSTRAINT "reviews_user_id_fkey" FOREIGN KEY ("user_id")
        REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "reviews_title_id_fkey" FOREIGN KEY ("title_id")
        REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "reviews_user_id_title_id_key" ON "reviews"("user_id", "title_id");
CREATE INDEX "reviews_title_id_created_at_id_idx" ON "reviews"("title_id", "created_at", "id");
