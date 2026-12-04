import { z } from "zod";
import { hasPermission, PERMISSION } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import {
  loadGroqEnvironment,
  groqConfigurationSchema,
  type GroqConfiguration,
  groqRoutingPolicySchema,
  type GroqRoutingPolicy,
} from "@townhawll/config/groq-env";
import { takeRateLimit } from "@townhawll/cache";
import { createLogger } from "@townhawll/observability/logger";
import { estimateGroqCost } from "@townhawll/integrations/groq-contracts";
import {
  createEnrichmentRepository,
  type Database,
  type EnrichmentContract,
} from "./repository.ts";
import { EnrichmentError } from "./contracts.ts";
import { dispatchEnrichments, type EnrichmentPublisher } from "./background.ts";
import { createCloudflareQueuePublisher } from "@townhawll/integrations/cloudflare-queue";
import { loadQueueProducerEnvironment } from "@townhawll/config/queue-env";

export function createEnrichmentService(dependencies: {
  requireStaff: () => Promise<StaffContext>;
  database?: Database;
  configuration?: () => GroqConfiguration;
  rateLimit?: typeof takeRateLimit;
  publish?: EnrichmentPublisher;
}) {
  const logger = createLogger("ai.enrichment");
  const database = async () =>
    dependencies.database ?? (await import("@townhawll/db")).db;
  const repository = async () => createEnrichmentRepository(await database());
  async function safe<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof EnrichmentError) throw error;
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        ["P2002", "P2025", "23505"].includes(String(error.code))
      )
        throw new EnrichmentError("CONFLICT");
      logger.error(
        { event: "enrichment.operation.failed" },
        "Enrichment operation failed.",
      );
      throw new EnrichmentError("UNAVAILABLE");
    }
  }
  async function rateLimit(actor: StaffContext) {
    const limit = await (dependencies.rateLimit ?? takeRateLimit)({
      namespace: "ai-enrichment",
      signal: actor.userId,
      limit: 20,
      windowSeconds: 60,
    });
    if (!limit.allowed) throw new EnrichmentError("RATE_LIMITED");
  }
  return {
    async request<T>(
      input: unknown,
      contract: EnrichmentContract<T>,
      requestId: string,
      routing: GroqRoutingPolicy = {},
    ) {
      return safe(async () => {
        const actor = await dependencies.requireStaff();
        if (
          actor.accountStatus !== "ACTIVE" ||
          !hasPermission(actor.roles, PERMISSION.CONTENT_CREATE) ||
          !hasPermission(actor.roles, PERMISSION.AI_VERIFY)
        )
          throw new EnrichmentError("FORBIDDEN");
        await rateLimit(actor);
        const parsed = groqConfigurationSchema.safeParse(
          (dependencies.configuration ?? loadGroqEnvironment)(),
        );
        if (!parsed.success) throw new EnrichmentError("INVALID_INPUT");
        const configuration = parsed.data;
        const policy = groqRoutingPolicySchema.safeParse(routing);
        if (
          !policy.success ||
          policy.data.credentialIds?.some(
            (id) => !configuration.credentials.some((c) => c.id === id),
          )
        )
          throw new EnrichmentError("INVALID_INPUT");
        const result = await (
          await repository()
        ).request(
          actor,
          input,
          contract,
          { settings: configuration.settings, routing: policy.data },
          requestId,
        );
        // The intent and audit are already committed. Dispatch failure cannot lose
        // the operation or roll back editorial state; scheduled recovery retries it.
        try {
          await dispatchEnrichments(
            await database(),
            dependencies.publish ??
              createCloudflareQueuePublisher(loadQueueProducerEnvironment()),
            { operationId: result.operation.id },
          );
        } catch {
          logger.warn(
            {
              event: "ai.dispatch.pending",
              operationId: result.operation.id,
              requestId,
            },
            "AI dispatch will be recovered.",
          );
        }
        return result;
      });
    },
    async cancel(id: string, requestId: string, reason: string) {
      return safe(async () => {
        const actor = await dependencies.requireStaff();
        await rateLimit(actor);
        return (await repository()).cancel(actor, id, requestId, reason);
      });
    },
    async inspect(id: string) {
      return safe(async () =>
        (await repository()).inspect(await dependencies.requireStaff(), id),
      );
    },
    async proposal(id: string) {
      return safe(async () =>
        (await repository()).proposal(await dependencies.requireStaff(), id),
      );
    },
    async usage(start: Date, end: Date) {
      return safe(async () => {
        const actor = await dependencies.requireStaff();
        if (
          actor.accountStatus !== "ACTIVE" ||
          !hasPermission(actor.roles, PERMISSION.AI_READ) ||
          !hasPermission(actor.roles, PERMISSION.OPERATIONS_READ)
        )
          throw new EnrichmentError("FORBIDDEN");
        if (
          !z.date().safeParse(start).success ||
          !z.date().safeParse(end).success ||
          start >= end ||
          end.getTime() - start.getTime() > 31 * 86400000
        )
          throw new EnrichmentError("INVALID_INPUT");
        const db = await database();
        const rows = await db.$queryRaw<
          {
            model: string;
            credentialId: string;
            organizationId: string | null;
            projectId: string | null;
            task: string;
            attempts: number;
            failures: number;
            uncertain: number;
            unknownUsage: number;
            inputTokens: string | null;
            outputTokens: string | null;
            totalTokens: string | null;
            reasoningTokens: string | null;
            cachedInputTokens: string | null;
          }[]
        >`SELECT a.model,a.credential_id AS "credentialId",a.organization_id AS "organizationId",a.project_id AS "projectId",o.task::text AS task,COUNT(*)::int AS attempts,
          COUNT(*) FILTER (WHERE a.status='FAILED')::int AS failures,
          COUNT(*) FILTER (WHERE a.outcome_uncertain)::int AS uncertain,
          COUNT(*) FILTER (WHERE a.input_tokens IS NULL OR a.output_tokens IS NULL OR a.total_tokens IS NULL)::int AS "unknownUsage",
          SUM(a.input_tokens)::text AS "inputTokens",SUM(a.output_tokens)::text AS "outputTokens",
          SUM(a.total_tokens)::text AS "totalTokens",SUM(a.reasoning_tokens)::text AS "reasoningTokens",
          CASE WHEN COUNT(*) FILTER (WHERE a.cached_input_tokens IS NULL)>0 THEN NULL ELSE SUM(a.cached_input_tokens)::text END AS "cachedInputTokens"
          FROM ai_provider_attempts a JOIN ai_enrichment_operations o ON o.id=a.operation_id
          WHERE a.started_at>=${start} AND a.started_at<${end} GROUP BY a.model,a.credential_id,a.organization_id,a.project_id,o.task
          ORDER BY a.model,a.credential_id,a.organization_id,a.project_id,o.task`;
        let prices: GroqConfiguration["pricing"] = {};
        try {
          prices = (dependencies.configuration ?? loadGroqEnvironment)()
            .pricing;
        } catch {
          /* Historical usage is readable after credentials are removed. */
        }
        return rows.map((r) => {
          const number = (v: string | null) =>
            v !== null && Number.isSafeInteger(Number(v)) ? Number(v) : null;
          return {
            ...r,
            estimatedCostUsd: r.unknownUsage
              ? null
              : estimateGroqCost(
                  {
                    inputTokens: number(r.inputTokens),
                    outputTokens: number(r.outputTokens),
                    totalTokens: number(r.totalTokens),
                    reasoningTokens: number(r.reasoningTokens),
                    cachedInputTokens: number(r.cachedInputTokens),
                  },
                  prices[r.model],
                ),
          };
        });
      });
    },
  };
}
