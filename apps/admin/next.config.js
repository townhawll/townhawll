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
    "@townhawll/content",
    "@townhawll/integrations",
    "@townhawll/audit",
    "@townhawll/db",
    "@townhawll/observability",
    "@townhawll/profile",
    "@townhawll/ui",
  ],
};

export default nextConfig;
