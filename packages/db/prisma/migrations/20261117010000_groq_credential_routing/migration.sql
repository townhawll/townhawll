BEGIN;
-- Historical explicit assignments remain intact. New operations carry routing policy instead.
ALTER TABLE ai_enrichment_operations ALTER COLUMN credential_id DROP NOT NULL;
-- Historical organization membership is unknown; never fabricate it from a credential label.
ALTER TABLE ai_provider_attempts ADD COLUMN organization_id VARCHAR(48),
  ADD COLUMN project_id VARCHAR(48), ADD COLUMN cooldown JSONB;
CREATE INDEX ai_provider_attempts_organization_id_project_id_model_started_idx
  ON ai_provider_attempts(organization_id,project_id,model,started_at);
ALTER TABLE ai_provider_attempts ADD CONSTRAINT ai_attempt_routing_metadata CHECK (
 (organization_id IS NULL OR organization_id ~ '^[a-z][a-z0-9_-]{0,47}$') AND
 (project_id IS NULL OR (organization_id IS NOT NULL AND project_id ~ '^[a-z][a-z0-9_-]{0,47}$')) AND
 (cooldown IS NULL OR (jsonb_typeof(cooldown)='object' AND octet_length(cooldown::text)<=1024))
);
COMMIT;
