import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// The fingerprint pins the checked-in public CA when resolving it in a trace.
const bundledCaFingerprint =
  "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA";

function bundledCaPath(moduleDirectory: string): string {
  let directory = moduleDirectory;
  for (;;) {
    const certificate = join(directory, "certificates", "prod-ca-2021.crt");
    if (existsSync(certificate)) {
      try {
        const ca = new X509Certificate(readFileSync(certificate));
        if (ca.fingerprint256 === bundledCaFingerprint) return certificate;
      } catch {
        // Report a safe error without leaking paths or connection settings.
      }
      throw new Error(
        "The bundled Supabase CA certificate could not be verified.",
      );
    }
    const parent = dirname(directory);
    if (parent === directory)
      throw new Error("The bundled Supabase CA certificate is missing.");
    directory = parent;
  }
}

export function resolveDatabaseUrl(
  connectionString: string,
  // Next.js emits this module in CommonJS server chunks. Use their runtime
  // directory there and the source module's directory for native Node ESM.
  moduleDirectory = typeof __dirname === "string"
    ? __dirname
    : import.meta.dirname,
): string {
  const url = URL.parse(connectionString);
  if (!url?.searchParams.getAll("sslrootcert").includes("bundled"))
    return connectionString;

  const modes = url.searchParams.getAll("sslmode");
  if (
    modes.length !== 1 ||
    modes[0] !== "verify-full" ||
    url.searchParams.getAll("sslrootcert").length !== 1
  ) {
    throw new Error(
      "The bundled Supabase CA requires exactly one sslmode=verify-full and one sslrootcert.",
    );
  }

  url.searchParams.set("sslrootcert", bundledCaPath(moduleDirectory));
  return url.href;
}
