DO $$
BEGIN
  -- The Prisma shadow database has no migration history or profiles to backfill.
  IF to_regclass('"_prisma_migrations"') IS NULL THEN
    RETURN;
  END IF;

  -- A saved privacy choice updates the profile timestamp. Older untouched
  -- rows could only have inherited false when the column was added.
  UPDATE "profiles" AS profile
  SET "activity_public" = true
  WHERE NOT profile."activity_public"
    AND profile."updated_at" < (
      SELECT date_trunc('milliseconds', MIN("started_at") AT TIME ZONE 'UTC')
      FROM "_prisma_migrations"
      WHERE "migration_name" = '20261210000000_add_profile_activity_visibility'
        AND "finished_at" IS NOT NULL
        AND "rolled_back_at" IS NULL
    );
END
$$;
