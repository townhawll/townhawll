BEGIN;

ALTER TABLE "franchises"
  ADD COLUMN "description" VARCHAR(2000),
  ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "archived_at" TIMESTAMP(3);

ALTER TABLE "title_franchises"
  ADD COLUMN "position" INTEGER,
  ADD CONSTRAINT "title_franchises_position_positive" CHECK ("position" > 0);

COMMIT;
