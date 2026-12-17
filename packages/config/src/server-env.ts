import { z } from "zod";

import {
  parseAdminSentryDsn,
  parseWebSentryDsn,
} from "@townhawll/config/public-env";

const runtimeEnvironmentSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
});

const LOCAL_DATABASE_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hasVerifiedRemoteDatabaseTls(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return true;
  }

  if (LOCAL_DATABASE_HOSTS.has(url.hostname.toLowerCase())) return true;

  return (
    url.searchParams.getAll("sslmode").length === 1 &&
    url.searchParams.get("sslmode") === "verify-full" &&
    url.searchParams.getAll("sslrootcert").length === 1 &&
    Boolean(url.searchParams.get("sslrootcert")?.trim())
  );
}

const dbEnvironmentSchema = runtimeEnvironmentSchema.extend({
  DATABASE_URL: z
    .string()
    .url()
    .refine(
      (value) =>
        value.startsWith("postgresql://") || value.startsWith("postgres://"),
      "DATABASE_URL must use the postgresql:// or postgres:// protocol.",
    )
    .refine(
      hasVerifiedRemoteDatabaseTls,
      "Remote DATABASE_URL must use sslmode=verify-full and sslrootcert.",
    ),
});

const redisEnvironmentSchema = z.object({
  REDIS_URL: z
    .string()
    .url()
    .refine(
      (value) => value.startsWith("redis://") || value.startsWith("rediss://"),
      "REDIS_URL must use the redis:// or rediss:// protocol.",
    ),
});

const authEnvironmentSchema = z.object({
  AUTH_GOOGLE_ID: z.string().trim().min(1, "AUTH_GOOGLE_ID is required."),
  AUTH_GOOGLE_SECRET: z
    .string()
    .trim()
    .min(1, "AUTH_GOOGLE_SECRET is required."),
  AUTH_SECRET: z
    .string()
    .min(32, "AUTH_SECRET must contain at least 32 characters."),
});

const appEnvironmentSchema = z.object({
  APP_URL: z
    .string()
    .url()
    .refine(
      (value) => value.startsWith("http://") || value.startsWith("https://"),
      "APP_URL must use the http:// or https:// protocol.",
    ),
});

const tmdbEnvironmentSchema = z.object({
  TMDB_ACCESS_TOKEN: z.string().trim().min(1, "TMDB_ACCESS_TOKEN is required."),
});

const igdbEnvironmentSchema = z.object({
  IGDB_CLIENT_ID: z.string().trim().min(1, "IGDB_CLIENT_ID is required."),
  IGDB_CLIENT_SECRET: z
    .string()
    .trim()
    .min(1, "IGDB_CLIENT_SECRET is required."),
});

const steamEnvironmentSchema = z.object({
  STEAM_API_KEY: z.string().trim().min(1, "STEAM_API_KEY is required."),
});

// Lazy and independent: disabled providers must not prevent unrelated apps starting.
export function loadTmdbEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = tmdbEnvironmentSchema.safeParse(environment);
  if (!result.success) throw invalidEnvironment(result.error);
  return result.data;
}

export function loadIgdbEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = igdbEnvironmentSchema.safeParse(environment);
  if (!result.success) throw invalidEnvironment(result.error);
  return result.data;
}

// Only required for authenticated Steam Web API calls, not public Store metadata.
export function loadSteamEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = steamEnvironmentSchema.safeParse(environment);
  if (!result.success) throw invalidEnvironment(result.error);
  return result.data;
}

const emailEnvironmentSchema = appEnvironmentSchema.extend({
  EMAIL_FROM: z.string().trim().min(1, "EMAIL_FROM is required."),
  RESEND_API_KEY: z.string().trim().min(1, "RESEND_API_KEY is required."),
});

const observabilityEnvironmentSchema = runtimeEnvironmentSchema.extend({
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

const optionalTrimmedString = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().trim().min(1).optional(),
);

const storageEnvironmentSchema = runtimeEnvironmentSchema.extend({
  STORAGE_DRIVER: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["local", "r2"]).optional(),
  ),
  R2_ACCOUNT_ID: optionalTrimmedString,
  R2_ACCESS_KEY_ID: optionalTrimmedString,
  R2_SECRET_ACCESS_KEY: optionalTrimmedString,
  R2_BUCKET_NAME: optionalTrimmedString,
  R2_PUBLIC_URL: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z
      .string()
      .url()
      .refine((value) => {
        const url = new URL(value);
        return (
          ["https:", "http:"].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        );
      }, "R2_PUBLIC_URL must be an HTTP(S) base URL without credentials, query parameters or a fragment.")
      .optional(),
  ),
});

const serverEnvironmentSchema = dbEnvironmentSchema.extend(
  redisEnvironmentSchema.shape,
);

const mediaProcessorEnvironmentSchema = z.object({
  MEDIA_PROCESSOR_INVOCATION_SECRET: z
    .string()
    .regex(
      /^[a-zA-Z0-9_-]{32,256}$/,
      "Use a dedicated base64url or hex secret of at least 32 characters.",
    ),
  MEDIA_PROCESSOR_HOST: z.string().trim().min(1).default("0.0.0.0"),
  PORT: z
    .string()
    .regex(/^\d{1,5}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(65535))
    .prefault("8080"),
});

function invalidEnvironment(error: z.ZodError): Error {
  return new Error(`Invalid server environment:\n${z.prettifyError(error)}`);
}

export function loadMediaProcessorEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = mediaProcessorEnvironmentSchema.safeParse(environment);
  if (!result.success) throw invalidEnvironment(result.error);
  return result.data;
}

export function loadDbEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = dbEnvironmentSchema.safeParse(environment);

  if (!result.success) {
    throw invalidEnvironment(result.error);
  }

  return result.data;
}

export function loadRedisEnvironment(
  environment: Record<string, string | undefined> = process.env,
) {
  const result = redisEnvironmentSchema.safeParse(environment);

  if (!result.success) {
    throw invalidEnvironment(result.error);
  }

  return result.data;
}

export function loadAuthEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = authEnvironmentSchema.safeParse(environment);

  if (!result.success) {
    throw invalidEnvironment(result.error);
  }

  return result.data;
}

export function loadEmailEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = emailEnvironmentSchema.safeParse(environment);

  if (!result.success) {
    throw invalidEnvironment(result.error);
  }

  return result.data;
}

export function loadAppEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = appEnvironmentSchema.safeParse(environment);

  if (!result.success) {
    throw invalidEnvironment(result.error);
  }

  return result.data;
}

export function loadServerEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = serverEnvironmentSchema.safeParse(environment);

  if (!result.success) {
    throw invalidEnvironment(result.error);
  }

  return result.data;
}

export function loadObservabilityEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const result = observabilityEnvironmentSchema.safeParse(environment);

  if (!result.success) {
    throw invalidEnvironment(result.error);
  }

  return result.data;
}

export type StorageEnvironment =
  | { driver: "local"; nodeEnv: "development" | "test" }
  | {
      driver: "r2";
      nodeEnv: "development" | "test" | "production";
      accountId: string;
      accessKeyId: string;
      secretAccessKey: string;
      bucketName: string;
      publicUrl: string;
    };

export function loadStorageEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
): StorageEnvironment {
  const result = storageEnvironmentSchema.safeParse(environment);
  if (!result.success) throw invalidEnvironment(result.error);

  const values = result.data;
  const r2Values = [
    values.R2_ACCOUNT_ID,
    values.R2_ACCESS_KEY_ID,
    values.R2_SECRET_ACCESS_KEY,
    values.R2_BUCKET_NAME,
    values.R2_PUBLIC_URL,
  ];
  const hasAnyR2Value = r2Values.some(Boolean);
  const hasAllR2Values = r2Values.every(Boolean);
  const driver = values.STORAGE_DRIVER ?? (hasAllR2Values ? "r2" : "local");

  if (hasAnyR2Value && !hasAllR2Values) {
    throw new Error(
      "Invalid server environment: all R2 variables are required when any R2 variable is configured.",
    );
  }
  if (driver === "local") {
    if (values.NODE_ENV === "production") {
      throw new Error(
        "Invalid server environment: production object storage must use the r2 driver.",
      );
    }
    return { driver, nodeEnv: values.NODE_ENV };
  }
  if (!hasAllR2Values) {
    throw new Error(
      "Invalid server environment: the r2 storage driver requires all R2 variables.",
    );
  }

  if (
    values.NODE_ENV === "production" &&
    !values.R2_PUBLIC_URL!.startsWith("https://")
  )
    throw new Error(
      "Invalid server environment: production R2_PUBLIC_URL must use HTTPS.",
    );

  return {
    driver,
    nodeEnv: values.NODE_ENV,
    accountId: values.R2_ACCOUNT_ID!,
    accessKeyId: values.R2_ACCESS_KEY_ID!,
    secretAccessKey: values.R2_SECRET_ACCESS_KEY!,
    bucketName: values.R2_BUCKET_NAME!,
    publicUrl: values.R2_PUBLIC_URL!,
  };
}

export function loadWebSentryEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  return {
    sentryDsn: parseWebSentryDsn(environment.NEXT_PUBLIC_SENTRY_DSN_WEB),
  };
}

export function loadAdminSentryEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  return {
    sentryDsn: parseAdminSentryDsn(environment.NEXT_PUBLIC_SENTRY_DSN_ADMIN),
  };
}

export type DbEnvironment = z.infer<typeof dbEnvironmentSchema>;
export type AppEnvironment = z.infer<typeof appEnvironmentSchema>;
export type RedisEnvironment = z.infer<typeof redisEnvironmentSchema>;
export type AuthEnvironment = z.infer<typeof authEnvironmentSchema>;
export type EmailEnvironment = z.infer<typeof emailEnvironmentSchema>;
export type ServerEnvironment = z.infer<typeof serverEnvironmentSchema>;
export type ObservabilityEnvironment = ReturnType<
  typeof loadObservabilityEnvironment
>;
