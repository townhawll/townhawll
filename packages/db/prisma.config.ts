import path from "node:path";

import { config as loadDotenv } from "dotenv";
import { defineConfig } from "prisma/config";

import { resolveDatabaseUrl } from "./src/database-url.ts";

loadDotenv({
  path: path.resolve(import.meta.dirname, "../../.env"),
  quiet: true,
});

const databaseUrl = process.env["DATABASE_URL"];

export default defineConfig({
  schema: "prisma",
  migrations: {
    path: "prisma/migrations",
  },
  ...(databaseUrl === undefined
    ? {}
    : {
        datasource: {
          url: resolveDatabaseUrl(databaseUrl),
        },
      }),
});
