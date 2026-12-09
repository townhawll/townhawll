import { randomUUID } from "node:crypto";
import { it, expect } from "vitest";
import { createWorkerDatabase } from "@townhawll/db/worker";
import { createEnrichmentService } from "@townhawll/ai/server";
import { connectivityTask } from "@townhawll/ai/tasks";
import { loadGroqEnvironment } from "@townhawll/config/groq-env";
import { resolveStaffAccess } from "../../../packages/auth/src/staff-context.ts";

it.skipIf(process.env.TOWNHAWLL_AI_LIVE !== "1")(
  "publishes one small structured operation through the deployed staging queue",
  async () => {
    const connectionString = process.env.AI_STAGING_DATABASE_URL;
    const actorId = process.env.AI_STAGING_ACTOR_ID,
      draftId = process.env.AI_STAGING_DRAFT_ID;
    if (!connectionString || !actorId || !draftId)
      throw new Error(
        "Explicit staging database, actor and dedicated draft IDs are required.",
      );
    const db = createWorkerDatabase({ connectionString });
    try {
      const user = await db.user.findUniqueOrThrow({
        where: { id: actorId },
        include: { staffRoleAssignments: true },
      });
      const access = resolveStaffAccess({
        id: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        name: user.name,
        roles: user.staffRoleAssignments.map((row) => row.role),
        status: user.status,
        username: null,
      });
      if (access.status !== "authorized")
        throw new Error("The staging actor is not authorized.");
      const draft = await db.editorialImportDraft.findUniqueOrThrow({
        where: { id: draftId },
      });
      const configuration = loadGroqEnvironment();
      configuration.settings = {
        ...configuration.settings,
        maxCompletionTokens: 256,
        reasoningEffort: "low",
      };
      // Use the same service and HTTP publisher as Next.js. This is explicitly opt-in
      // and retains the operation, receipt and audit evidence in staging.
      const service = createEnrichmentService({
        database: db,
        requireStaff: () => Promise.resolve(access.staff),
        configuration: () => configuration,
      });
      const input = {
        draftId,
        revision: draft.revision,
        task: connectivityTask.task,
        idempotencyKey: randomUUID(),
      };
      const { operation } = await service.request(
        input,
        connectivityTask,
        randomUUID(),
      );
      await expect
        .poll(
          async () =>
            (
              await db.aiEnrichmentOperation.findUniqueOrThrow({
                where: { id: operation.id },
              })
            ).status,
          { timeout: 120000, interval: 1000 },
        )
        .toBe("COMPLETED");
      const attempts = await db.aiProviderAttempt.findMany({
        where: { operationId: operation.id },
      });
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({
        status: "SUCCEEDED",
        outcomeUncertain: false,
      });
      expect(attempts[0]!.totalTokens).toBeGreaterThan(0);
      expect(
        await db.aiEnrichmentProposal.findUnique({
          where: { operationId: operation.id },
        }),
      ).toMatchObject({ data: { ok: true } });
      expect(
        (
          await db.editorialImportDraft.findUniqueOrThrow({
            where: { id: draftId },
          })
        ).revision,
      ).toBe(draft.revision);
      const replay = await service.request(
        input,
        connectivityTask,
        randomUUID(),
      );
      expect(replay.operation.id).toBe(operation.id);
      expect(
        await db.aiProviderAttempt.count({
          where: { operationId: operation.id },
        }),
      ).toBe(1);
      console.info(
        JSON.stringify({
          operationId: operation.id,
          status: "COMPLETED",
          attemptCount: attempts.length,
          usage: {
            inputTokens: attempts[0]!.inputTokens,
            outputTokens: attempts[0]!.outputTokens,
            totalTokens: attempts[0]!.totalTokens,
          },
        }),
      );
    } finally {
      await db.$disconnect();
    }
  },
  150000,
);
