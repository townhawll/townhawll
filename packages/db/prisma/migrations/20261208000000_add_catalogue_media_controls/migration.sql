CREATE TYPE "CatalogueMediaSwitch" AS ENUM ('INGESTION', 'PROCESSING', 'MAINTENANCE');

CREATE TABLE "catalogue_media_controls" (
    "key" "CatalogueMediaSwitch" NOT NULL,
    "paused" BOOLEAN NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalogue_media_controls_pkey" PRIMARY KEY ("key")
);
