-- Preserve existing URLs, including legacy formats. New-format validation lives
-- at the catalogue creation boundary; title/date corrections never rename URLs.
CREATE FUNCTION preserve_catalogue_title_slug() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.slug IS DISTINCT FROM OLD.slug THEN
    RAISE EXCEPTION 'Catalogue title slugs cannot change after creation'
      USING ERRCODE = '23514', CONSTRAINT = 'titles_slug_immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER titles_slug_immutable
BEFORE UPDATE OF slug ON titles
FOR EACH ROW EXECUTE FUNCTION preserve_catalogue_title_slug();
