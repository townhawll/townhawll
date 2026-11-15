ALTER TABLE "game_metadata" ADD COLUMN "audio_language_codes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
