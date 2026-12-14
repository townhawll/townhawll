export type WorkerDevMode = "local" | "shared";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const SECURE_SSL_MODES = new Set(["require", "verify-ca", "verify-full"]);

export function parseWorkerDevMode(raw?: string): WorkerDevMode {
  const normalized = raw?.trim().toLowerCase();
  if (!normalized) return "local";
  if (normalized === "local" || normalized === "shared") return normalized;
  throw new Error(
    'Invalid TOWNHAWLL_WORKER_DEV_MODE. Supported values are "local" and "shared".',
  );
}

function isLocalHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname.toLowerCase());
}

function hasSecureSsl(url: URL): boolean {
  const sslMode = url.searchParams.get("sslmode")?.trim().toLowerCase();
  const ssl = url.searchParams.get("ssl")?.trim().toLowerCase();
  return Boolean((sslMode && SECURE_SSL_MODES.has(sslMode)) || ssl === "true");
}

/** Automatic local Cron emulation must never dispatch work from a production database. */
export function requireLocalDevelopmentDatabase(
  environment: Record<string, string | undefined>,
): { mode: WorkerDevMode } {
  if (environment.NODE_ENV === "production") {
    throw new Error(
      "Worker development mode is blocked when NODE_ENV=production.",
    );
  }

  const mode = parseWorkerDevMode(environment.TOWNHAWLL_WORKER_DEV_MODE);
  const rawWorkerUrl =
    environment.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
    environment.WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE;
  const rawAppUrl = environment.DATABASE_URL;

  if (!rawWorkerUrl?.trim() || !rawAppUrl?.trim()) {
    throw new Error(
      "Missing Worker database configuration: set DATABASE_URL and CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE.",
    );
  }

  let workerUrl: URL;
  let appUrl: URL;
  try {
    workerUrl = new URL(rawWorkerUrl.trim());
    appUrl = new URL(rawAppUrl.trim());
  } catch {
    throw new Error("Invalid Worker database URL configuration.");
  }

  if (
    !["postgres:", "postgresql:"].includes(workerUrl.protocol) ||
    !["postgres:", "postgresql:"].includes(appUrl.protocol)
  ) {
    throw new Error("Invalid Worker database URL protocol.");
  }

  if (workerUrl.href !== appUrl.href) {
    throw new Error(
      "Application DATABASE_URL and Worker Hyperdrive connection string do not match.",
    );
  }

  if (mode === "local") {
    if (!isLocalHost(workerUrl.hostname)) {
      throw new Error(
        "Hosted database rejected in local Worker development mode. Set TOWNHAWLL_WORKER_DEV_MODE=shared with an approved shared development target to use a hosted database.",
      );
    }
    return { mode };
  }

  if (isLocalHost(workerUrl.hostname)) {
    throw new Error(
      "Localhost database rejected in shared Worker development mode. Use TOWNHAWLL_WORKER_DEV_MODE=local for local Docker.",
    );
  }

  const expectedHost = environment.TOWNHAWLL_WORKER_SHARED_DB_HOST?.trim();
  const expectedPort =
    environment.TOWNHAWLL_WORKER_SHARED_DB_PORT?.trim() || "5432";
  const expectedDb = environment.TOWNHAWLL_WORKER_SHARED_DB_NAME?.trim();

  if (!expectedHost || !expectedDb) {
    throw new Error(
      "Missing shared development database target: set TOWNHAWLL_WORKER_SHARED_DB_HOST and TOWNHAWLL_WORKER_SHARED_DB_NAME.",
    );
  }

  if (!hasSecureSsl(workerUrl)) {
    throw new Error(
      "Shared Worker development database requires TLS (for example, ?sslmode=require).",
    );
  }

  const actualHost = workerUrl.hostname.toLowerCase();
  const actualPort = workerUrl.port || "5432";
  const actualDb = workerUrl.pathname.replace(/^\/+/, "");

  if (
    actualHost !== expectedHost.toLowerCase() ||
    actualPort !== expectedPort ||
    actualDb !== expectedDb
  ) {
    throw new Error(
      "Shared database target mismatch: connection does not match the configured shared development host, port, or database name.",
    );
  }

  return { mode };
}

/** Reuse the production outbox recovery handler; never overlap local invocations. */
export function startLocalRecovery(
  recover: () => Promise<void>,
  onError: () => void,
  intervalMs = 5000,
) {
  let stopped = false,
    failed = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  async function tick() {
    try {
      await recover();
      failed = false;
    } catch {
      if (!stopped && !failed) onError();
      failed = true;
    } finally {
      if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
    }
  }
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
