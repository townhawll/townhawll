import { defineConfig } from "eslint/config";
import { baseConfig } from "@townhawll/eslint-config/base";

export default defineConfig([{ ignores: ["**/.wrangler/**"] }, ...baseConfig]);
