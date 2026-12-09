import { defineConfig } from "vitest/config";

// Database suites mutate the shared taxonomy snapshot and must run independently.
export default defineConfig({ test: { fileParallelism: false } });
