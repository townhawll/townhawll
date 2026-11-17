BEGIN;
-- CreateEnum
CREATE TYPE "AiEnrichmentTask" AS ENUM ('OVERVIEW_GENRES', 'KEYWORDS', 'FRANCHISE_DISCOVERY', 'BIOGRAPHY_RESEARCH');

-- CreateEnum
CREATE TYPE "AiEnrichmentStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AiDispatchStatus" AS ENUM ('PENDING', 'CLAIMED', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "AiAttemptStatus" AS ENUM ('STARTED', 'SUCCEEDED', 'FAILED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AiProposalStatus" AS ENUM ('PENDING', 'STALE', 'ACCEPTED', 'REJECTED');

-- CreateTable
CREATE TABLE "ai_enrichment_operations" (
    "id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "actor_id" TEXT NOT NULL,
    "task" "AiEnrichmentTask" NOT NULL,
    "status" "AiEnrichmentStatus" NOT NULL DEFAULT 'PENDING',
    "draft_revision" INTEGER NOT NULL,
    "target_identity" JSONB NOT NULL,
    "target_key" VARCHAR(200) NOT NULL,
    "input_fingerprint" CHAR(64) NOT NULL,
    "configuration" JSONB NOT NULL,
    "configuration_fingerprint" CHAR(64) NOT NULL,
    "prompt_version" VARCHAR(100) NOT NULL,
    "policy_version" VARCHAR(100) NOT NULL,
    "output_contract" VARCHAR(100) NOT NULL,
    "output_schema_fingerprint" CHAR(64) NOT NULL,
    "taxonomy_version" CHAR(64),
    "taxonomy_snapshot" JSONB,
    "reuse_fingerprint" CHAR(64) NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "model" VARCHAR(128) NOT NULL,
    "credential_id" VARCHAR(48) NOT NULL,
    "request_id" VARCHAR(128) NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "lease_token" UUID,
    "lease_epoch" INTEGER NOT NULL DEFAULT 0,
    "lease_expires_at" TIMESTAMP(3),
    "execution_service" VARCHAR(64),
    "dispatch_status" "AiDispatchStatus" NOT NULL DEFAULT 'PENDING',
    "dispatch_token" UUID,
    "dispatch_lease_until" TIMESTAMP(3),
    "dispatch_count" INTEGER NOT NULL DEFAULT 0,
    "next_dispatch_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMP(3),
    "last_error_code" VARCHAR(64),
    "failure_retryable" BOOLEAN NOT NULL DEFAULT false,
    "retry_after_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "ai_enrichment_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_provider_attempts" (
    "id" UUID NOT NULL,
    "operation_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "lease_epoch" INTEGER NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "model" VARCHAR(128) NOT NULL,
    "credential_id" VARCHAR(48) NOT NULL,
    "request_id" VARCHAR(128) NOT NULL,
    "status" "AiAttemptStatus" NOT NULL DEFAULT 'STARTED',
    "started_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "http_status" INTEGER,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "total_tokens" INTEGER,
    "reasoning_tokens" INTEGER,
    "cached_input_tokens" INTEGER,
    "error_code" VARCHAR(64),
    "retryable" BOOLEAN NOT NULL DEFAULT false,
    "retry_after_ms" INTEGER,
    "provider_request_id" VARCHAR(128),
    "outcome_uncertain" BOOLEAN NOT NULL DEFAULT true,
    "receipt_fingerprint" CHAR(64),

    CONSTRAINT "ai_provider_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_enrichment_proposals" (
    "id" UUID NOT NULL,
    "operation_id" UUID NOT NULL,
    "status" "AiProposalStatus" NOT NULL DEFAULT 'PENDING',
    "contract_version" INTEGER NOT NULL DEFAULT 1,
    "output_contract" VARCHAR(100) NOT NULL,
    "data" JSONB NOT NULL,
    "data_fingerprint" CHAR(64) NOT NULL,
    "evidence_references" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_enrichment_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_enrichment_operations_draft_id_created_at_idx" ON "ai_enrichment_operations"("draft_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_enrichment_operations_status_lease_expires_at_idx" ON "ai_enrichment_operations"("status", "lease_expires_at");

-- CreateIndex
CREATE INDEX "ai_enrichment_operations_dispatch_status_next_dispatch_at_idx" ON "ai_enrichment_operations"("dispatch_status", "next_dispatch_at");

-- CreateIndex
CREATE INDEX "ai_enrichment_operations_reuse_fingerprint_status_idx" ON "ai_enrichment_operations"("reuse_fingerprint", "status");

-- CreateIndex
CREATE INDEX "ai_enrichment_operations_task_model_credential_id_created_a_idx" ON "ai_enrichment_operations"("task", "model", "credential_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_enrichment_operations_actor_id_idempotency_key_key" ON "ai_enrichment_operations"("actor_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "ai_provider_attempts_provider_model_credential_id_started_a_idx" ON "ai_provider_attempts"("provider", "model", "credential_id", "started_at");

-- CreateIndex
CREATE INDEX "ai_provider_attempts_status_started_at_idx" ON "ai_provider_attempts"("status", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_provider_attempts_operation_id_sequence_key" ON "ai_provider_attempts"("operation_id", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "ai_enrichment_proposals_operation_id_key" ON "ai_enrichment_proposals"("operation_id");

-- CreateIndex
CREATE INDEX "ai_enrichment_proposals_status_created_at_idx" ON "ai_enrichment_proposals"("status", "created_at");

-- AddForeignKey
ALTER TABLE "ai_enrichment_operations" ADD CONSTRAINT "ai_enrichment_operations_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "editorial_import_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_enrichment_operations" ADD CONSTRAINT "ai_enrichment_operations_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_provider_attempts" ADD CONSTRAINT "ai_provider_attempts_operation_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "ai_enrichment_operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_enrichment_proposals" ADD CONSTRAINT "ai_enrichment_proposals_operation_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "ai_enrichment_operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Coalesce identical active work across admins without pooling credentials or losing actor-scoped idempotency.
CREATE UNIQUE INDEX ai_enrichment_active_fingerprint_key ON ai_enrichment_operations(reuse_fingerprint)
WHERE status IN ('PENDING','RUNNING');
ALTER TABLE ai_enrichment_operations ADD CONSTRAINT ai_operation_bounds CHECK
(attempt_count BETWEEN 0 AND 5 AND lease_epoch>=0 AND dispatch_count>=0 AND draft_revision>=0
 AND octet_length(configuration::text)<=16384
 AND (taxonomy_snapshot IS NULL OR octet_length(taxonomy_snapshot::text)<=262144)
 AND credential_id !~ '^gsk_');
ALTER TABLE ai_provider_attempts ADD CONSTRAINT ai_attempt_bounds CHECK
(sequence BETWEEN 1 AND 5 AND lease_epoch>0 AND provider='GROQ' AND credential_id !~ '^gsk_'
 AND (duration_ms IS NULL OR duration_ms>=0)
 AND (input_tokens IS NULL OR input_tokens>=0) AND (output_tokens IS NULL OR output_tokens>=0)
 AND (total_tokens IS NULL OR total_tokens>=0) AND (reasoning_tokens IS NULL OR reasoning_tokens>=0)
 AND (cached_input_tokens IS NULL OR cached_input_tokens>=0)
 AND (finished_at IS NULL OR finished_at>=started_at));
ALTER TABLE ai_enrichment_proposals ADD CONSTRAINT ai_proposal_bounds CHECK
(contract_version=1 AND octet_length(data::text)<=65536 AND cardinality(evidence_references)<=20);
CREATE FUNCTION enforce_ai_operation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF (NEW.draft_id,NEW.actor_id,NEW.task,NEW.draft_revision,NEW.target_identity,NEW.target_key,
 NEW.input_fingerprint,NEW.configuration,NEW.configuration_fingerprint,NEW.prompt_version,
 NEW.policy_version,NEW.output_contract,NEW.output_schema_fingerprint,NEW.taxonomy_version,
 NEW.taxonomy_snapshot,NEW.reuse_fingerprint,NEW.idempotency_key,NEW.model,NEW.credential_id,NEW.created_at)
 IS DISTINCT FROM
 (OLD.draft_id,OLD.actor_id,OLD.task,OLD.draft_revision,OLD.target_identity,OLD.target_key,
 OLD.input_fingerprint,OLD.configuration,OLD.configuration_fingerprint,OLD.prompt_version,
 OLD.policy_version,OLD.output_contract,OLD.output_schema_fingerprint,OLD.taxonomy_version,
 OLD.taxonomy_snapshot,OLD.reuse_fingerprint,OLD.idempotency_key,OLD.model,OLD.credential_id,OLD.created_at)
 THEN RAISE EXCEPTION 'Immutable AI operation context' USING ERRCODE='23514'; END IF;
 IF NEW.status<>OLD.status AND NOT (
 (OLD.status='PENDING' AND NEW.status IN ('RUNNING','FAILED','CANCELLED')) OR
 (OLD.status='RUNNING' AND NEW.status IN ('COMPLETED','FAILED','CANCELLED')))
 THEN RAISE EXCEPTION 'Invalid AI operation transition' USING ERRCODE='23514'; END IF;
 IF NEW.attempt_count<OLD.attempt_count OR NEW.lease_epoch<OLD.lease_epoch
 THEN RAISE EXCEPTION 'Invalid AI execution sequence' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_operation_integrity BEFORE UPDATE ON ai_enrichment_operations
FOR EACH ROW EXECUTE FUNCTION enforce_ai_operation();
COMMIT;
