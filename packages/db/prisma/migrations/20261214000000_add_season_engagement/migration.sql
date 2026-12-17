BEGIN;

-- DropIndex
DROP INDEX "ratings_title_id_category_idx";

-- DropIndex
DROP INDEX "reviews_title_id_created_at_id_idx";

-- DropIndex
DROP INDEX "reviews_user_id_title_id_key";

-- AlterTable
ALTER TABLE "ratings" DROP CONSTRAINT "ratings_pkey",
ADD COLUMN     "season_id" TEXT,
ADD COLUMN     "season_key" TEXT NOT NULL DEFAULT '',
ADD CONSTRAINT "ratings_pkey" PRIMARY KEY ("user_id", "title_id", "season_key");

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "season_id" TEXT,
ADD COLUMN     "season_key" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "season_watches" (
    "user_id" TEXT NOT NULL,
    "season_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "season_watches_pkey" PRIMARY KEY ("user_id","season_id")
);

-- CreateIndex
CREATE INDEX "season_watches_season_id_idx" ON "season_watches"("season_id");

-- CreateIndex
CREATE UNIQUE INDEX "seasons_id_series_title_id_key" ON "seasons"("id", "series_title_id");

-- CreateIndex
CREATE INDEX "ratings_season_id_title_id_idx" ON "ratings"("season_id", "title_id");

-- CreateIndex
CREATE INDEX "ratings_title_id_season_key_category_idx" ON "ratings"("title_id", "season_key", "category");

-- CreateIndex
CREATE INDEX "reviews_season_id_title_id_idx" ON "reviews"("season_id", "title_id");

-- CreateIndex
CREATE INDEX "reviews_title_id_season_key_created_at_id_idx" ON "reviews"("title_id", "season_key", "created_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_user_id_title_id_season_key_key" ON "reviews"("user_id", "title_id", "season_key");

-- AddForeignKey
ALTER TABLE "season_watches" ADD CONSTRAINT "season_watches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "season_watches" ADD CONSTRAINT "season_watches_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "seasons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_season_id_title_id_fkey" FOREIGN KEY ("season_id", "title_id") REFERENCES "seasons"("id", "series_title_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_season_id_title_id_fkey" FOREIGN KEY ("season_id", "title_id") REFERENCES "seasons"("id", "series_title_id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "ratings" ADD CONSTRAINT "ratings_season_scope_check"
  CHECK ("season_key" = COALESCE("season_id", ''));
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_season_scope_check"
  CHECK ("season_key" = COALESCE("season_id", ''));

COMMIT;
