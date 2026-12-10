CREATE TYPE "RatingCategory" AS ENUM (
    'TOP_OF_THE_LINE', 'HOOKED', 'ON_EDGE', 'TRAIN_WRECK'
);

CREATE TABLE "ratings" (
    "user_id" TEXT NOT NULL,
    "title_id" TEXT NOT NULL,
    "category" "RatingCategory" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ratings_pkey" PRIMARY KEY ("user_id", "title_id"),
    CONSTRAINT "ratings_user_id_fkey" FOREIGN KEY ("user_id")
        REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ratings_title_id_fkey" FOREIGN KEY ("title_id")
        REFERENCES "titles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ratings_title_id_category_idx" ON "ratings"("title_id", "category");
