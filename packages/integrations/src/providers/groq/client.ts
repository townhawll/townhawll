import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  groqConfigurationSchema,
  groqSettingsSchema,
  loadGroqEnvironment,
  type GroqConfiguration,
  groqRoutingPolicySchema,
} from "@townhawll/config/groq-env";
import { createLogger } from "@townhawll/observability/logger";
import { createProviderHttpClient } from "../../http/client.ts";
import { ProviderHttpError } from "../../http/errors.ts";
import { wait } from "../../http/scheduler.ts";
import { readJsonResponse } from "../../http/response.ts";
import { createGroqRouter, type GroqCooldownStore } from "./router.ts";
import { groqFailureCooldown, type LimitHeaders } from "./limits.ts";
import {
  GroqError,
  unknownGroqUsage,
  type GroqAttemptReceipt,
  type GroqAttemptStart,
  type GroqUsage,
  type GroqCooldown,
} from "./contracts.ts";

const requestSchema = z
  .object({
    messages: z
      .array(
        z.strictObject({
          role: z.enum(["system", "user"]),
          content: z.string().min(1).max(64000),
        }),
      )
      .min(1)
      .max(16),
    requestId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
    schemaName: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
    routing: groqRoutingPolicySchema.default({}),
    settings: z
      .strictObject({
        model: groqSettingsSchema.shape.model.removeDefault().optional(),
        maxCompletionTokens: groqSettingsSchema.shape.maxCompletionTokens
          .removeDefault()
          .optional(),
        temperature: groqSettingsSchema.shape.temperature
          .removeDefault()
          .optional(),
        reasoningEffort: groqSettingsSchema.shape.reasoningEffort
          .removeDefault()
          .optional(),
        structuredMode: groqSettingsSchema.shape.structuredMode
          .removeDefault()
          .optional(),
      })
      .optional(),
    timeoutMs: z.number().int().min(1).max(60000).default(15000),
    maxAttempts: z.number().int().min(1).max(5).default(3),
  })
  .refine(
    (r) => r.messages.reduce((n, m) => n + m.content.length, 0) <= 128000,
  );

const tokens = z.number().int().min(0).max(2_147_483_647).nullish();
const usageSchema = z.object({
  prompt_tokens: tokens,
  completion_tokens: tokens,
  total_tokens: tokens,
  completion_tokens_details: z.object({ reasoning_tokens: tokens }).nullish(),
  prompt_tokens_details: z.object({ cached_tokens: tokens }).nullish(),
});
function usageFrom(raw: unknown): GroqUsage {
  const value = usageSchema.safeParse(raw);
  if (!value.success) return unknownGroqUsage();
  const u = value.data;
  return {
    inputTokens: u.prompt_tokens ?? null,
    outputTokens: u.completion_tokens ?? null,
    totalTokens: u.total_tokens ?? null,
    reasoningTokens: u.completion_tokens_details?.reasoning_tokens ?? null,
    cachedInputTokens: u.prompt_tokens_details?.cached_tokens ?? null,
  };
}
const envelopeSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable(),
          refusal: z.string().nullish(),
        }),
        finish_reason: z.string().nullable(),
      }),
    )
    .length(1),
  x_groq: z
    .object({ id: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/) })
    .optional(),
});
function strictObjects(schema: unknown): boolean {
  if (Array.isArray(schema)) return schema.every(strictObjects);
  if (!schema || typeof schema !== "object") return true;
  const value = schema as Record<string, unknown>;
  if (value.type === "object") {
    const properties =
      value.properties && typeof value.properties === "object"
        ? Object.keys(value.properties)
        : [];
    const required = Array.isArray(value.required) ? value.required : [];
    if (
      value.additionalProperties !== false ||
      properties.some((key) => !required.includes(key))
    )
      return false;
  }
  return Object.values(value).every(strictObjects);
}
function classify(error: unknown, errorBody: unknown): GroqError {
  if (error instanceof GroqError) return error;
  if (!(error instanceof ProviderHttpError))
    return new GroqError("NETWORK", true);
  if (error.code === "HTTP") {
    if (
      error.status === 400 &&
      z
        .object({
          error: z.object({ code: z.literal("json_validate_failed") }),
        })
        .safeParse(errorBody).success
    )
      return new GroqError("SCHEMA_INVALID");
    if (error.status === 401) return new GroqError("AUTHENTICATION");
    if (error.status === 403) return new GroqError("FORBIDDEN");
    if (error.status === 429)
      return new GroqError("RATE_LIMIT", true, error.retryAfterMs);
    if ([408, 498, 500, 502, 503, 504].includes(error.status ?? 0))
      return new GroqError("UNAVAILABLE", true, error.retryAfterMs);
    return new GroqError("INVALID_REQUEST");
  }
  if (error.code === "QUEUE_FULL") return new GroqError("UNAVAILABLE", true);
  return new GroqError(
    error.code === "INVALID_RESPONSE" ? "INVALID_RESPONSE" : error.code,
    ["NETWORK", "TIMEOUT"].includes(error.code),
  );
}

/** All credential selection and cooldown decisions go through the shared-state router. */
export function createGroqClient(
  configuration: GroqConfiguration = loadGroqEnvironment(),
  dependencies: {
    fetch?: typeof fetch;
    logger?: Pick<ReturnType<typeof createLogger>, "info">;
    cooldowns?: GroqCooldownStore;
  } = {},
) {
  const parsed = groqConfigurationSchema.safeParse(configuration);
  if (!parsed.success) throw new GroqError("CONFIGURATION");
  const config = parsed.data,
    logger = dependencies.logger ?? createLogger("integrations.groq");
  const router = createGroqRouter(config.credentials, dependencies.cooldowns);
  const clients = new Map<
    string,
    ReturnType<typeof createProviderHttpClient>
  >();
  function transport(id: string) {
    let client = clients.get(id);
    if (!client) {
      client = createProviderHttpClient(
        {
          provider: "GROQ",
          baseUrl: "https://api.groq.com/",
          concurrency: 1,
          requestsPerSecond: 1,
          maxPending: 20,
          maxAttempts: 1,
          timeoutMs: 60000,
          totalTimeoutMs: 60000,
          maxResponseBytes: 512 * 1024,
        },
        dependencies.fetch ? { fetch: dependencies.fetch } : {},
      );
      clients.set(id, client);
    }
    return client;
  }
  async function generateStructured<T>(
    input: z.input<typeof requestSchema> & {
      schema: z.ZodType<T>;
      signal?: AbortSignal;
      beforeAttempt?: (attempt: GroqAttemptStart) => Promise<void>;
      onAttempt?: (receipt: GroqAttemptReceipt) => Promise<void>;
    },
  ): Promise<{ data: T; receipt: GroqAttemptReceipt }> {
    const parsedRequest = requestSchema.safeParse(input);
    if (!parsedRequest.success) throw new GroqError("INVALID_REQUEST");
    const r = parsedRequest.data,
      settings = groqSettingsSchema.parse({
        ...config.settings,
        ...r.settings,
      });
    let responseFormat: object;
    try {
      const schema = z.toJSONSchema(input.schema, {
        target: "draft-7",
        io: "output",
      });
      if (
        JSON.stringify(schema).length > 64000 ||
        schema.type !== "object" ||
        (settings.structuredMode === "json_schema" && !strictObjects(schema))
      )
        throw new Error();
      responseFormat =
        settings.structuredMode === "json_schema"
          ? {
              type: "json_schema",
              json_schema: { name: r.schemaName, strict: true, schema },
            }
          : { type: "json_object" };
    } catch {
      throw new GroqError("CONFIGURATION");
    }
    const deadline = AbortSignal.timeout(r.timeoutMs),
      signal = AbortSignal.any([
        deadline,
        ...(input.signal ? [input.signal] : []),
      ]);
    function routingCall<U>(work: Promise<U>): Promise<U> {
      return new Promise((resolve, reject) => {
        const cancel = () =>
          reject(
            new GroqError(
              input.signal?.aborted ? "CANCELLED" : "TIMEOUT",
              !input.signal?.aborted,
            ),
          );
        if (signal.aborted) {
          cancel();
          void work.catch(() => undefined);
          return;
        }
        signal.addEventListener("abort", cancel, { once: true });
        void work.then(
          (value) => {
            signal.removeEventListener("abort", cancel);
            resolve(value);
          },
          (error: unknown) => {
            signal.removeEventListener("abort", cancel);
            reject(
              error instanceof Error
                ? error
                : new GroqError("ROUTING_UNAVAILABLE", true),
            );
          },
        );
      });
    }
    let sequence = 0,
      selections = 0,
      lastReceipt: GroqAttemptReceipt | null = null;
    async function select() {
      try {
        return await routingCall(router.select(r.routing));
      } catch (error) {
        const safe =
          error instanceof GroqError
            ? error
            : new GroqError("ROUTING_UNAVAILABLE", true);
        if (safe.code === "NO_ELIGIBLE_CREDENTIAL")
          logger.info(
            { event: "groq.routing.exhausted", requestId: r.requestId },
            "No eligible Groq credential.",
          );
        throw new GroqError(
          safe.code,
          safe.retryable,
          safe.retryAfterMs,
          lastReceipt,
        );
      }
    }
    while (sequence < r.maxAttempts && selections++ < r.maxAttempts * 3 + 16) {
      if (input.signal?.aborted)
        throw new GroqError("CANCELLED", false, null, lastReceipt);
      if (deadline.aborted)
        throw new GroqError("TIMEOUT", true, null, lastReceipt);
      const credential = await select();
      if (lastReceipt && lastReceipt.credentialId !== credential.id)
        logger.info(
          {
            event: "groq.failover",
            requestId: r.requestId,
            fromCredentialId: lastReceipt.credentialId,
            credentialId: credential.id,
            organizationId: credential.organizationId,
            projectId: credential.projectId ?? null,
          },
          "Groq credential failover.",
        );
      let start: GroqAttemptStart | null = null,
        callbackFailed = false,
        received = false;
      let preflightFailure: GroqError | null = null,
        status: number | null = null,
        providerRequestId: string | null = null,
        retryAfterMs: number | null = null;
      let errorBody: unknown = null,
        usage = unknownGroqUsage(),
        failure: GroqError | null = null,
        result: { data: T } | null = null;
      const routingState: { cooldown: GroqCooldown | null; failed: boolean } = {
        cooldown: null,
        failed: false,
      };
      let headers: LimitHeaders = {
        remainingRequests: null,
        remainingTokens: null,
        resetRequests: null,
        resetTokens: null,
      };
      try {
        const raw = await transport(credential.id).requestJson({
          path: "/openai/v1/chat/completions",
          method: "POST",
          retryable: false,
          signal,
          headers: {
            Authorization: `Bearer ${credential.apiKey}`,
            "Content-Type": "application/json",
            "X-Request-ID": r.requestId,
          },
          body: JSON.stringify({
            model: settings.model,
            messages: r.messages,
            max_completion_tokens: settings.maxCompletionTokens,
            temperature: settings.temperature,
            ...(settings.model.startsWith("openai/gpt-oss-")
              ? { reasoning_effort: settings.reasoningEffort }
              : {}),
            response_format: responseFormat,
            stream: false,
          }),
          beforeSend: async () => {
            try {
              await routingCall(router.assertAvailable(credential));
            } catch (error) {
              preflightFailure =
                error instanceof GroqError
                  ? error
                  : new GroqError("ROUTING_UNAVAILABLE", true);
              throw preflightFailure;
            }
            start = {
              id: randomUUID(),
              provider: "GROQ",
              sequence: ++sequence,
              model: settings.model,
              credentialId: credential.id,
              organizationId: credential.organizationId,
              projectId: credential.projectId ?? null,
              requestId: r.requestId,
              startedAt: new Date().toISOString(),
            };
            try {
              await input.beforeAttempt?.(start);
            } catch {
              callbackFailed = true;
              throw new Error("Attempt persistence failed.");
            }
          },
          onResponse: (meta) => {
            received = true;
            status = meta.status;
            providerRequestId = meta.requestId;
            retryAfterMs = meta.retryAfterMs;
          },
          onRateLimitHeaders: (meta) => {
            headers = meta;
          },
          onErrorResponse: async (response, errorSignal) => {
            try {
              errorBody = await readJsonResponse(
                response,
                "GROQ",
                16384,
                AbortSignal.any([errorSignal, AbortSignal.timeout(200)]),
              );
            } catch {
              /* Ignore malformed/oversized private error payloads; HTTP classification still applies. */
            }
            routingState.cooldown = groqFailureCooldown(
              response.status,
              retryAfterMs,
              headers,
              credential,
              errorBody,
            );
            if (routingState.cooldown) {
              try {
                await routingCall(
                  router.block(credential, routingState.cooldown),
                );
              } catch {
                routingState.failed = true;
              }
            }
          },
        });
        if (raw && typeof raw === "object" && "usage" in raw)
          usage = usageFrom(raw.usage);
        const response = envelopeSchema.safeParse(raw);
        if (!response.success) throw new GroqError("INVALID_RESPONSE");
        providerRequestId ??= response.data.x_groq?.id ?? null;
        const choice = response.data.choices[0]!;
        if (choice.finish_reason === "length") throw new GroqError("TRUNCATED");
        if (
          choice.finish_reason !== "stop" ||
          choice.message.refusal ||
          choice.message.content === null
        )
          throw new GroqError("INVALID_RESPONSE");
        let value: unknown;
        try {
          value = JSON.parse(choice.message.content);
        } catch {
          throw new GroqError("INVALID_JSON");
        }
        const validated = input.schema.safeParse(value);
        if (!validated.success) throw new GroqError("SCHEMA_INVALID");
        result = { data: validated.data };
      } catch (error) {
        failure = callbackFailed
          ? new GroqError("RECEIPT_UNAVAILABLE")
          : (preflightFailure ??
            (input.signal?.aborted
              ? new GroqError("CANCELLED")
              : deadline.aborted
                ? new GroqError("TIMEOUT", true)
                : classify(error, errorBody)));
      }
      if (callbackFailed) throw failure!;
      if (!start) {
        if (failure?.code === "NO_ELIGIBLE_CREDENTIAL") continue; // Another worker blocked this scope while this request was queued.
        throw failure ?? new GroqError("INVALID_RESPONSE");
      }
      const started: GroqAttemptStart = start;
      if (errorBody && typeof errorBody === "object" && "usage" in errorBody)
        usage = usageFrom(errorBody.usage);
      const cooldown = routingState.cooldown;
      if (cooldown) {
        logger.info(
          {
            event: "groq.cooldown",
            credentialId: credential.id,
            organizationId: credential.organizationId,
            projectId: credential.projectId ?? null,
            scope: cooldown.scope,
            until: cooldown.until,
            requestId: r.requestId,
          },
          "Groq scope cooling down.",
        );
      }
      const receipt: GroqAttemptReceipt = {
        ...started,
        finishedAt: new Date().toISOString(),
        durationMs: Math.max(0, Date.now() - Date.parse(started.startedAt)),
        status: failure ? "FAILED" : "SUCCEEDED",
        errorCode: failure?.code ?? null,
        retryable: failure?.retryable ?? false,
        retryAfterMs: failure?.retryAfterMs ?? null,
        httpStatus: status,
        providerRequestId,
        usage,
        cooldown,
        outcomeUncertain:
          !!failure &&
          (!received ||
            ["NETWORK", "TIMEOUT", "CANCELLED"].includes(failure.code)),
      };
      try {
        await input.onAttempt?.(receipt);
      } catch {
        throw new GroqError("RECEIPT_UNAVAILABLE", false, null, receipt);
      }
      lastReceipt = receipt;
      logger.info(
        {
          event: "groq.attempt",
          attemptId: receipt.id,
          requestId: r.requestId,
          provider: "GROQ",
          model: settings.model,
          credentialId: credential.id,
          organizationId: credential.organizationId,
          projectId: credential.projectId ?? null,
          durationMs: receipt.durationMs,
          outcome: receipt.status,
          errorCategory: receipt.errorCode,
          usage,
        },
        "Groq attempt finished.",
      );
      if (routingState.failed)
        throw new GroqError("ROUTING_UNAVAILABLE", true, null, receipt);
      if (!failure) {
        if (!result) throw new GroqError("INVALID_RESPONSE");
        return { data: result.data, receipt };
      }
      if (["RATE_LIMIT", "AUTHENTICATION", "FORBIDDEN"].includes(failure.code))
        continue;
      if (
        failure.code !== "UNAVAILABLE" ||
        receipt.outcomeUncertain ||
        (failure.retryAfterMs ?? 0) > 2000 ||
        sequence >= r.maxAttempts
      )
        throw new GroqError(
          failure.code,
          failure.retryable,
          failure.retryAfterMs,
          receipt,
        );
      try {
        await wait(
          Math.max(
            failure.retryAfterMs ?? 0,
            250 + Math.floor(Math.random() * 250),
          ),
          signal,
        );
      } catch {
        throw new GroqError(
          input.signal?.aborted ? "CANCELLED" : "TIMEOUT",
          true,
          null,
          receipt,
        );
      }
    }
    await select(); // Distinguish exhausted scopes from a request's total attempt budget.
    throw new GroqError("ATTEMPT_LIMIT", true, null, lastReceipt);
  }
  return { generateStructured };
}
