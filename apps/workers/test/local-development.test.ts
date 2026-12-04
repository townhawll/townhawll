import { afterEach, describe, expect, it, vi } from "vitest";
import {
  requireLocalDevelopmentDatabase,
  startLocalRecovery,
} from "../scripts/local-recovery.ts";

const local = "postgresql://local:local@127.0.0.1:5433/local_test";
const environment = {
  DATABASE_URL: local,
  CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: local,
};
afterEach(() => vi.useRealTimers());
describe("local background development", () => {
  it("accepts matching local databases and the legacy Wrangler setting", () => {
    expect(() => requireLocalDevelopmentDatabase(environment)).not.toThrow();
    expect(() =>
      requireLocalDevelopmentDatabase({
        DATABASE_URL: local,
        WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: local,
      }),
    ).not.toThrow();
  });
  it("rejects missing, mismatched, hosted and production settings without leaking URLs", () => {
    for (const candidate of [
      {},
      { ...environment, DATABASE_URL: local + "_other" },
      { ...environment, NODE_ENV: "production" },
      {
        DATABASE_URL: "postgresql://secret:password@hosted.example/db",
        CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
          "postgresql://secret:password@hosted.example/db",
      },
    ]) {
      expect(() => requireLocalDevelopmentDatabase(candidate)).toThrow(
        "Local Worker development requires matching local DATABASE_URL",
      );
      try {
        requireLocalDevelopmentDatabase(candidate);
      } catch (error) {
        expect(String(error)).not.toMatch(/secret|password|hosted.example/);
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
