/** Automatic local Cron emulation must never dispatch work from a hosted database. */
export function requireLocalDevelopmentDatabase(
  environment: Record<string, string | undefined>,
) {
  const value =
    environment.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
    environment.WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE;
  try {
    const worker = new URL(value ?? ""),
      app = new URL(environment.DATABASE_URL ?? "");
    if (
      environment.NODE_ENV === "production" ||
      !["postgres:", "postgresql:"].includes(worker.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(worker.hostname) ||
      worker.href !== app.href
    )
      throw new Error();
  } catch {
    throw new Error(
      "Local Worker development requires matching local DATABASE_URL and CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE settings in the root .env.",
    );
  }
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
