/** @type {import("next").NextConfig} */
const nextConfig = {
  agentRules: false,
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
