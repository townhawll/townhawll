import { defineConfig } from "eslint/config";

import { nextConfig } from "@townhawll/eslint-config/next";

export default defineConfig(nextConfig, {
  files: ["e2e/*.ts"],
  rules: {
    "turbo/no-undeclared-env-vars": [
      "warn",
      { allowList: ["^TOWNHAWLL_E2E_DATABASE_URL$", "^TOWNHAWLL_E2E_CHROME$"] },
    ],
  },
});
