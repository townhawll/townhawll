import { afterEach, describe, expect, it, vi } from "vitest";
import { loadDbEnvironment } from "@townhawll/config/server-env";
import {
  parseWorkerDevMode,
  requireLocalDevelopmentDatabase,
  startLocalRecovery,
} from "../scripts/local-recovery.ts";

const local = "postgresql://local:local@127.0.0.1:5433/local_test";
const shared =
  "postgresql://shared_user:secret_pass@shared-db.example.test:5432/townhawll_dev?sslmode=verify-full&sslrootcert=%2Fpath%2Fto%2Fsupabase-ca.crt";

const localEnv = {
  DATABASE_URL: local,
  CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: local,
};

const sharedEnv = {
  TOWNHAWLL_WORKER_DEV_MODE: "shared",
  DATABASE_URL: shared,
  CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: shared,
  TOWNHAWLL_WORKER_SHARED_DB_HOST: "shared-db.example.test",
  TOWNHAWLL_WORKER_SHARED_DB_PORT: "5432",
  TOWNHAWLL_WORKER_SHARED_DB_NAME: "townhawll_dev",
};

afterEach(() => vi.useRealTimers());

describe("worker development modes", () => {
  it("defaults to local mode and rejects unknown modes", () => {
    expect(parseWorkerDevMode(undefined)).toBe("local");
    expect(parseWorkerDevMode("")).toBe("local");
    expect(parseWorkerDevMode("local")).toBe("local");
    expect(parseWorkerDevMode("SHARED")).toBe("shared");
    expect(() => parseWorkerDevMode("staging")).toThrow(
      "Invalid TOWNHAWLL_WORKER_DEV_MODE",
    );
  });

  it("accepts matching local databases and the legacy Wrangler setting", () => {
    expect(requireLocalDevelopmentDatabase(localEnv)).toStrictEqual({
      mode: "local",
    });
    expect(
      requireLocalDevelopmentDatabase({
        DATABASE_URL: local,
        WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: local,
      }),
    ).toStrictEqual({ mode: "local" });
  });

  it("rejects missing, invalid, mismatched, hosted, and production settings in local mode without leaking URLs", () => {
    const cases: Array<[Record<string, string | undefined>, string]> = [
      [{}, "Missing Worker database configuration"],
      [
        {
          DATABASE_URL: "not-a-url",
          CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: "not-a-url",
        },
        "Invalid Worker database URL",
      ],
      [{ ...localEnv, DATABASE_URL: `${local}_other` }, "do not match"],
      [{ ...localEnv, NODE_ENV: "production" }, "NODE_ENV=production"],
      [
        {
          DATABASE_URL: "postgresql://secret:password@hosted.example/db",
          CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
            "postgresql://secret:password@hosted.example/db",
        },
        "Hosted database rejected in local Worker development mode",
      ],
    ];

    for (const [candidate, expectedMessage] of cases) {
      expect(() => requireLocalDevelopmentDatabase(candidate)).toThrow(
        expectedMessage,
      );
      try {
        requireLocalDevelopmentDatabase(candidate);
      } catch (error) {
        expect(String(error)).not.toMatch(
          /secret|password|hosted\.example|127\.0\.0\.1/,
        );
      }
    }
  });

  it("accepts a valid shared development configuration", () => {
    expect(requireLocalDevelopmentDatabase(sharedEnv)).toStrictEqual({
      mode: "shared",
    });
  });

  it("requires verified TLS for remote application database URLs but preserves local Docker URLs", () => {
    expect(loadDbEnvironment({ DATABASE_URL: local }).DATABASE_URL).toBe(local);
    expect(loadDbEnvironment({ DATABASE_URL: shared }).DATABASE_URL).toBe(
      shared,
    );
    expect(() =>
      loadDbEnvironment({
        DATABASE_URL:
          "postgresql://shared_user:secret_pass@shared-db.example.test:5432/townhawll_dev?sslmode=require",
      }),
    ).toThrow(
      "Remote DATABASE_URL must use sslmode=verify-full and sslrootcert",
    );
  });

  it("rejects missing, insecure, mismatched, localhost, and production configurations in shared mode without leaking secrets", () => {
    const insecureShared =
      "postgresql://shared_user:secret_pass@shared-db.example.test:5432/townhawll_dev";
    const incompleteSsl =
      "postgresql://shared_user:secret_pass@shared-db.example.test:5432/townhawll_dev?sslmode=require";
    const cases: Array<[Record<string, string | undefined>, string]> = [
      [{ ...sharedEnv, NODE_ENV: "production" }, "NODE_ENV=production"],
      [
        {
          ...sharedEnv,
          DATABASE_URL: local,
          CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: local,
        },
        "Localhost database rejected in shared Worker development mode",
      ],
      [
        { ...sharedEnv, TOWNHAWLL_WORKER_SHARED_DB_HOST: undefined },
        "Missing shared development database target",
      ],
      [
        { ...sharedEnv, TOWNHAWLL_WORKER_SHARED_DB_NAME: undefined },
        "Missing shared development database target",
      ],
      [
        { ...sharedEnv, TOWNHAWLL_WORKER_SHARED_DB_HOST: "other.example.test" },
        "Shared database target mismatch",
      ],
      [
        { ...sharedEnv, TOWNHAWLL_WORKER_SHARED_DB_PORT: "6543" },
        "Shared database target mismatch",
      ],
      [
        { ...sharedEnv, TOWNHAWLL_WORKER_SHARED_DB_NAME: "production_db" },
        "Shared database target mismatch",
      ],
      [
        {
          ...sharedEnv,
          DATABASE_URL: incompleteSsl,
          CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
            incompleteSsl,
        },
        "requires full TLS certificate verification",
      ],
      [
        {
          ...sharedEnv,
          DATABASE_URL: insecureShared,
          CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
            insecureShared,
        },
        "requires full TLS certificate verification",
      ],
      [
        {
          ...sharedEnv,
          DATABASE_URL:
            "postgresql://shared_user:secret_pass@shared-db.example.test:5432/townhawll_dev?sslmode=verify-full",
          CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
            "postgresql://shared_user:secret_pass@shared-db.example.test:5432/townhawll_dev?sslmode=verify-full",
        },
        "requires full TLS certificate verification",
      ],
      [
        {
          ...sharedEnv,
          CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: `${shared}&application_name=other`,
        },
        "do not match",
      ],
    ];

    for (const [candidate, expectedMessage] of cases) {
      expect(() => requireLocalDevelopmentDatabase(candidate)).toThrow(
        expectedMessage,
      );
      try {
        requireLocalDevelopmentDatabase(candidate);
      } catch (error) {
        expect(String(error)).not.toMatch(
          /secret_pass|shared_user|shared-db\.example\.test/,
        );
      }
    }
  });

  it("dispatches immediately, never overlaps recovery and stops cleanly", async () => {
    vi.useFakeTimers();
    let complete: (() => void) | undefined;
    const recover = vi.fn(
      () => new Promise<void>((resolve) => (complete = resolve)),
    );
    const stop = startLocalRecovery(recover, vi.fn());
    expect(recover).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20000);
    expect(recover).toHaveBeenCalledTimes(1);
    complete!();
    await vi.advanceTimersByTimeAsync(5000);
    expect(recover).toHaveBeenCalledTimes(2);
    stop();
    complete!();
    await vi.advanceTimersByTimeAsync(20000);
    expect(recover).toHaveBeenCalledTimes(2);
  });

  it("retries recovery failures without flooding logs or losing later work", async () => {
    vi.useFakeTimers();
    const recover = vi
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error("private database details"))
        .mockRejectedValueOnce(new Error("private database details"))
        .mockResolvedValueOnce()
        .mockRejectedValueOnce(new Error("private database details")),
      report = vi.fn();
    const stop = startLocalRecovery(recover, report);
    await vi.advanceTimersByTimeAsync(15000);
    expect(recover).toHaveBeenCalledTimes(4);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith();
    stop();
  });
});
