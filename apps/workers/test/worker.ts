// Only provider HTTP is mocked; queue delivery, Prisma, Redis and execution are real.
import { createWorker, type Env } from "../src/index.ts";
import { z } from "zod";

const consumer = createWorker({
  fetch: (_url, init) => {
    const url = new URL(_url instanceof Request ? _url.url : _url);
    if (url.pathname.startsWith("/internal/media/")) return fetch(_url, init);
    let output: unknown = { ok: true };
    try {
      const request = z
        .object({ messages: z.array(z.object({ content: z.string() })) })
        .parse(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
      const context = z
        .object({
          evidence: z.array(z.object({ id: z.string(), kind: z.string() })),
          vocabulary: z.unknown().optional(),
        })
        .parse(JSON.parse(request.messages.at(-1)!.content));
      const description = context.evidence.find(
        (row) => row.kind === "DESCRIPTION",
      )!;
      output = context.vocabulary
        ? {
            version: 1,
            suggestions: [
              {
                id: "keywords:espionage",
                rationale:
                  "An undercover spy operation is central to the supplied premise.",
                basis: "DIRECT",
                prominence: "DEFINING",
                evidenceIds: [description.id],
                spoilerRisk: false,
              },
            ],
          }
        : {
            version: 1,
            overview: {
              status: "PROPOSED",
              text: "An investigator searches a secluded town for answers about a disappearance while residents protect their closely guarded secrets.",
              evidenceIds: [description.id],
              diagnostics: [],
            },
            genres: {
              suggestions: [
                {
                  id: "genres:drama",
                  rationale: "The central conflict supports Drama.",
                  evidenceIds: [description.id],
                },
              ],
              diagnostics: [],
            },
          };
    } catch {
      /* The connectivity task deliberately has no title evidence. */
    }
    return Promise.resolve(
      Response.json(
        {
          choices: [
            {
              message: { content: JSON.stringify(output) },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
        },
        { headers: { "x-request-id": "local-queue-request" } },
      ),
    );
  },
});

// Test-only DLQ observation; this binding and consumer are never deployed.
export default {
  ...consumer,
  async queue(
    batch: MessageBatch<unknown>,
    env: Env & { DLQ_RECEIPTS: KVNamespace },
  ) {
    if (
      ["ai-queue-test-dlq", "townhawll-media-development-dlq"].includes(
        batch.queue,
      )
    ) {
      for (const message of batch.messages) {
        await env.DLQ_RECEIPTS.put(
          batch.queue === "ai-queue-test-dlq" ? "last" : "last-media",
          JSON.stringify(message.body),
        );
        message.ack();
      }
    } else await consumer.queue(batch, env);
  },
};
