import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import { readE2eDatabase } from "./database";

const databaseUrl = readE2eDatabase();

export const adminOrigin = "http://127.0.0.1:3101";
export const webOrigin = "http://127.0.0.1:3100";
const env = {
  REDIS_URL: "redis://127.0.0.1:6379/15",
  APP_URL: webOrigin,
  AUTH_SECRET: randomUUID(),
  AUTH_TRUST_HOST: "true",
  AUTH_GOOGLE_ID: "e2e-local-fixture",
  AUTH_GOOGLE_SECRET: "e2e-local-fixture",
  TMDB_ACCESS_TOKEN: "",
  IGDB_CLIENT_ID: "",
  IGDB_CLIENT_SECRET: "",
  GROQ_API_KEY: "",
  GROQ_API_KEYS: "",
  GROQ_CREDENTIALS_JSON: "",
  CLOUDFLARE_QUEUES_API_TOKEN: "",
  MEDIA_PROCESSOR_ORIGIN: "",
  MEDIA_PROCESSOR_INVOCATION_SECRET: "",
  R2_ACCOUNT_ID: "",
  R2_ACCESS_KEY_ID: "",
  R2_SECRET_ACCESS_KEY: "",
  R2_BUCKET_NAME: "",
  R2_PUBLIC_URL: "",
  STORAGE_DRIVER: "local",
  NEXT_PUBLIC_SENTRY_DSN_ADMIN: "",
  NEXT_PUBLIC_SENTRY_DSN_WEB: "",
  NEXT_TELEMETRY_DISABLED: "1",
};

export default defineConfig({
  testDir: ".",
  testMatch: "*.e2e.ts",
  outputDir: "../../../test-results/catalogue",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  globalSetup: "./database.ts",
  use: {
    baseURL: adminOrigin,
    ...(process.env.TOWNHAWLL_E2E_CHROME === "1" && { channel: "chrome" }),
  },
  webServer: databaseUrl
    ? [
        {
          command: "pnpm exec next dev --hostname 127.0.0.1 --port 3101",
          cwd: fileURLToPath(new URL("..", import.meta.url)),
          url: adminOrigin + "/api/health",
          timeout: 90_000,
          reuseExistingServer: false,
          env: { ...env, DATABASE_URL: databaseUrl },
        },
        {
          command: "pnpm exec next dev --hostname 127.0.0.1 --port 3100",
          cwd: fileURLToPath(new URL("../../web", import.meta.url)),
          url: webOrigin,
          timeout: 90_000,
          reuseExistingServer: false,
          env: { ...env, DATABASE_URL: databaseUrl },
        },
      ]
    : [],
});
