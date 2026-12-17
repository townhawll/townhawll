ALTER TABLE "franchises" ADD COLUMN "cover_object_key" TEXT;
CREATE UNIQUE INDEX "franchises_cover_object_key_key" ON "franchises"("cover_object_key");
