ALTER TABLE "people" ADD COLUMN "archived_at" TIMESTAMP(3);

CREATE INDEX "people_archived_at_name_id_idx" ON "people"("archived_at", "name", "id");

CREATE TABLE "person_aliases" (
    "id" TEXT NOT NULL,
    "person_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalized_key" TEXT NOT NULL,
    CONSTRAINT "person_aliases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "person_aliases_person_id_normalized_key_key"
ON "person_aliases"("person_id", "normalized_key");

ALTER TABLE "person_aliases" ADD CONSTRAINT "person_aliases_person_id_fkey"
FOREIGN KEY ("person_id") REFERENCES "people"("id") ON DELETE CASCADE ON UPDATE CASCADE;
