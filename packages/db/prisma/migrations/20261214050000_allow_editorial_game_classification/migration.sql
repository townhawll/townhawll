-- A working draft can be explicitly reclassified before import. The separate
-- terminal-import trigger continues to make every completed draft immutable.
CREATE OR REPLACE FUNCTION enforce_editorial_draft_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.creator_id, NEW.provider, NEW.provider_entity, NEW.provider_external_id, NEW.title_type, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.creator_id, OLD.provider, OLD.provider_entity, OLD.provider_external_id, OLD.title_type, OLD.created_at)
    OR ((NEW.destination, NEW.parent_title_id) IS DISTINCT FROM (OLD.destination, OLD.parent_title_id)
        AND (OLD.title_type <> 'GAME' OR NEW.status <> 'WORKING'))
    OR NEW.revision <> OLD.revision + 1 OR OLD.status = 'DISCARDED'
    OR (NEW.status <> 'DISCARDED' AND (NEW.data->'source' IS DISTINCT FROM OLD.data->'source' OR NEW.data->'gameSupplement' IS DISTINCT FROM OLD.data->'gameSupplement')) THEN
    RAISE EXCEPTION 'Invalid editorial draft identity, revision or terminal transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;

