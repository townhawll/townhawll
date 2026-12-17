import { resolve } from "node:path";

/** @type {import("next").NextConfig} */
const nextConfig = {
  agentRules: false,
  outputFileTracingRoot: resolve(import.meta.dirname, "../.."),
  outputFileTracingIncludes: {
    "/*": ["../../certificates/prod-ca-2021.crt"],
  },
  transpilePackages: [
    "@townhawll/auth",
    "@townhawll/cache",
    "@townhawll/config",
    "@townhawll/db",
    "@townhawll/email",
    "@townhawll/notifications",
    "@townhawll/observability",
    "@townhawll/profile",
    "@townhawll/storage",
    "@townhawll/ui",
  ],
};

export default nextConfig;
