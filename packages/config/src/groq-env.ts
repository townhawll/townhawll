import { z } from "zod";

const label = z.string().regex(/^(?!gsk_)[a-z][a-z0-9_-]{0,47}$/);
export const groqCredentialsSchema = z
  .array(
    z.strictObject({
      id: label,
      apiKey: z.string().regex(/^gsk_[A-Za-z0-9_-]{20,200}$/),
      organizationId: label,
      projectId: label.optional(),
      enabled: z.boolean().default(true),
      priority: z.number().int().min(0).max(1000).default(100),
      workloads: z
        .array(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/))
        .max(16)
        .default([]),
    }),
  )
  .min(1)
  .max(16)
  .superRefine((keys, ctx) => {
    if (
      new Set(keys.map((k) => k.id)).size !== keys.length ||
      new Set(keys.map((k) => k.apiKey)).size !== keys.length
    )
      ctx.addIssue({
        code: "custom",
        message: "Duplicate credential configuration.",
      });
  });
export const groqSettingsSchema = z.strictObject({
  model: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,127}$/)
    .default("openai/gpt-oss-120b"),
  maxCompletionTokens: z.number().int().min(1).max(16384).default(2048),
  temperature: z.number().min(0).max(2).default(0.2),
  reasoningEffort: z.enum(["low", "medium", "high"]).default("medium"),
  structuredMode: z.enum(["json_schema", "json_object"]).default("json_schema"),
});
export const groqPricingSchema = z.record(
  z.string().min(1).max(128),
  z.strictObject({
    inputPerMillionUsd: z.number().finite().nonnegative(),
    outputPerMillionUsd: z.number().finite().nonnegative(),
    cachedInputPerMillionUsd: z.number().finite().nonnegative().optional(),
  }),
);
export const groqConfigurationSchema = z.strictObject({
  credentials: groqCredentialsSchema,
  settings: groqSettingsSchema,
  pricing: groqPricingSchema.default({}),
});
export type GroqConfiguration = z.infer<typeof groqConfigurationSchema>;
export type GroqSettings = z.infer<typeof groqSettingsSchema>;

// Deliberately never include Zod issues, supplied values or JSON parser errors.
export function loadGroqEnvironment(
  environment: Record<string, string | undefined> = process.env,
): GroqConfiguration {
  try {
    if (
      environment.GROQ_API_KEY ||
      environment.GROQ_API_KEYS ||
      environment.GROQ_PRIMARY_CREDENTIAL_ID
    )
      throw new Error(); // Refuse competing/ambiguous credential formats.
    const credentials = groqCredentialsSchema.parse(
      JSON.parse(environment.GROQ_CREDENTIALS_JSON ?? ""),
    );
    const pricing: unknown = environment.GROQ_MODEL_PRICING_JSON
      ? JSON.parse(environment.GROQ_MODEL_PRICING_JSON)
      : {};
    return groqConfigurationSchema.parse({
      credentials,
      settings: { model: environment.GROQ_MODEL || undefined },
      pricing,
    });
  } catch {
    throw new Error(
      "Invalid Groq configuration. Check GROQ_CREDENTIALS_JSON, GROQ_MODEL and GROQ_MODEL_PRICING_JSON.",
    );
  }
}

export type GroqCredential = GroqConfiguration["credentials"][number];
export type GroqCredentialMetadata = Omit<GroqCredential, "apiKey">;
export const groqRoutingPolicySchema = z.strictObject({
  workload: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
    .optional(),
  credentialIds: z
    .array(label)
    .min(1)
    .max(16)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
});
export type GroqRoutingPolicy = z.infer<typeof groqRoutingPolicySchema>;
