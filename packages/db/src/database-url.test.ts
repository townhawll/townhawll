import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pg from "pg";
import { loadDbEnvironment } from "@townhawll/config/server-env";
import { describe, expect, it } from "vitest";
import { resolveDatabaseUrl } from "./database-url.ts";

const hosted = "postgresql://user:password@db.example.test:5432/db";
const bundled = `${hosted}?sslmode=verify-full&sslrootcert=bundled`;

describe("database CA resolution", () => {
  it("resolves the tracked CA without changing the endpoint or TLS mode", () => {
    const resolved = new URL(resolveDatabaseUrl(bundled));
    expect(resolved.host).toBe("db.example.test:5432");
    expect(resolved.pathname).toBe("/db");
    expect(resolved.searchParams.get("sslmode")).toBe("verify-full");
    const caPath = resolve(
      import.meta.dirname,
      "../../../certificates/prod-ca-2021.crt",
    );
    expect(resolved.searchParams.get("sslrootcert")).toBe(caPath);

    const client = new pg.Client({ connectionString: resolved.href });
    expect(client.ssl).toHaveProperty("ca", readFileSync(caPath, "utf8"));
    expect(client.ssl).not.toHaveProperty("rejectUnauthorized", false);
    expect(client.ssl).not.toHaveProperty("checkServerIdentity");
  });

  it("preserves a loopback Docker URL and an existing explicit CA path", () => {
    for (const url of [
      "postgresql://user:password@localhost:5433/db",
      `${hosted}?sslmode=verify-full&sslrootcert=C%3A%5Ccertificates%5Cca.crt`,
    ]) {
      expect(resolveDatabaseUrl(url)).toBe(url);
    }
  });

  it.each([
    `${hosted}?sslmode=verify-full`,
    `${hosted}?sslmode=no-verify&sslrootcert=bundled`,
    `${bundled}&sslmode=no-verify`,
    `${bundled}&sslrootcert=other`,
  ])("rejects missing, insecure, or ambiguous hosted TLS settings", (url) => {
    expect(() => loadDbEnvironment({ DATABASE_URL: url })).toThrow(
      /sslmode=verify-full and sslrootcert/,
    );
  });

  it("fails safely when the bundled file is missing or replaced", () => {
    const root = mkdtempSync(join(tmpdir(), "townhawll-ca-"));
    try {
      expect(() => resolveDatabaseUrl(bundled, root)).toThrow(
        /certificate is missing/,
      );
      const certificates = join(root, "certificates");
      mkdirSync(certificates);
      writeFileSync(join(certificates, "prod-ca-2021.crt"), "invalid");
      expect(() => resolveDatabaseUrl(bundled, root)).toThrow(
        /certificate could not be verified/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
