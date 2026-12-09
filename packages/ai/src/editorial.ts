import { createLogger } from "@townhawll/observability/logger";
import type { StaffContext } from "@townhawll/auth/staff-context";
import {
  loadGroqEnvironment,
  groqRoutingPolicySchema,
  type GroqConfiguration,
} from "@townhawll/config/groq-env";
import { fingerprint } from "./fingerprints.ts";
import { takeRateLimit } from "@townhawll/cache";
import { createEditorialRepository } from "@townhawll/content/editorial-repository";
import {
  EditorialDraftError,
  type EditorialDraft,
} from "@townhawll/content/editorial-contracts";
import { createEnrichmentService } from "./service.ts";
import { createEditorialEnrichmentRepository } from "./editorial-repository.ts";
import {
  requireEditorial,
  requireEditorialPermission,
  type Database,
} from "./repository.ts";
import { EnrichmentError } from "./contracts.ts";
import { editorialTasks } from "./tasks.ts";
import type { EnrichmentPublisher } from "./background.ts";
import {
  editorialAiRequestSchema,
  type EditorialAiState,
} from "./title-proposal.ts";

export function createEditorialEnrichmentService(dependencies: {
  requireStaff: () => Promise<StaffContext>;
  database?: Database;
  configuration?: () => GroqConfiguration;
  publish?: EnrichmentPublisher;
  rateLimit?: typeof takeRateLimit;
}) {
  const operations = createEnrichmentService(dependencies);
  return {
    async execute(
      raw: unknown,
      requestId: string,
    ): Promise<{ state: EditorialAiState | null; draft?: EditorialDraft }> {
      try {
        const parsed = editorialAiRequestSchema.safeParse(raw);
        if (!parsed.success) throw new EnrichmentError("INVALID_INPUT");
        const input = parsed.data,
          staff = await dependencies.requireStaff();
        requireEditorialPermission(staff);
        if (input.action === "status") {
          const limit = await (dependencies.rateLimit ?? takeRateLimit)({
            namespace: "ai-status",
            signal: staff.userId,
            limit: 120,
            windowSeconds: 60,
          });
          if (!limit.allowed) throw new EnrichmentError("RATE_LIMITED");
        }
        const db = dependencies.database ?? (await import("@townhawll/db")).db;
        const repository = createEditorialEnrichmentRepository(db);
        if (input.action === "status")
          return {
            state: await repository.latest(staff, input.draftId, input.task),
          };
        if (input.action === "decide") {
          const limit = await (dependencies.rateLimit ?? takeRateLimit)({
            namespace: "ai-review",
            signal: staff.userId,
            limit: 40,
            windowSeconds: 60,
          });
          if (!limit.allowed) throw new EnrichmentError("RATE_LIMITED");
          const changed = await repository.decide(staff, input, requestId);
          return {
            state: await repository.latest(staff, input.draftId, input.task),
            draft: changed,
          };
        }
        const draft = await createEditorialRepository(db).get(
          staff,
          input.draftId,
        );
        requireEditorial(staff, { creatorId: draft.creatorId });
        if (draft.revision !== input.revision)
          throw new EnrichmentError("CONFLICT");
        const current = await repository.latest(
          staff,
          input.draftId,
          input.task,
        );
        if (
          current &&
          !current.stale &&
          ["PENDING", "RUNNING"].includes(current.status)
        )
          return { state: current };
        if (
          current &&
          !current.stale &&
          !input.regenerate &&
          current.actionable
        ) {
          const configuration = (
            dependencies.configuration ?? loadGroqEnvironment
          )();
          const expected = fingerprint({
            ...configuration.settings,
            routing: groqRoutingPolicySchema.parse({ workload: input.task }),
          });
          const stored = await db.aiEnrichmentOperation.findUnique({
            where: { id: current.operationId },
            select: { configurationFingerprint: true },
          });
          if (stored?.configurationFingerprint === expected)
            return { state: current };
        }
        try {
          await operations.request(
            {
              draftId: input.draftId,
              revision: input.revision,
              task: input.task,
              idempotencyKey: input.idempotencyKey,
            },
            editorialTasks[input.task],
            requestId,
          );
        } catch (error) {
          if (!(
            error instanceof EnrichmentError &&
            error.code === "ACTIVE_OPERATION"
          ))
            throw error;
        }
        return {
          state: await repository.latest(staff, input.draftId, input.task),
        };
      } catch (error) {
        if (error instanceof EnrichmentError) throw error;
        if (
          error instanceof EditorialDraftError &&
          ["FORBIDDEN", "NOT_FOUND", "CONFLICT", "INVALID_INPUT"].includes(
            error.code,
          )
        )
          throw new EnrichmentError(
            error.code as
              "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "INVALID_INPUT",
          );
        createLogger("ai.editorial").error(
          { event: "ai.editorial.failed" },
          "Editorial enrichment request failed.",
        );
        throw new EnrichmentError("UNAVAILABLE");
      }
    },
  };
}
