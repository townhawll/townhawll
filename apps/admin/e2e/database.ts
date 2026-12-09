export function readE2eDatabase() {
  const url = URL.parse(process.env.TOWNHAWLL_E2E_DATABASE_URL ?? "");
  return url &&
    url.protocol === "postgresql:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
    !url.search &&
    !url.hash &&
    /^\/townhawll_e2e_[a-z0-9_]+_test$/.test(url.pathname)
    ? url.href
    : undefined;
}

export default function prepareE2eDatabase() {
  const databaseUrl = readE2eDatabase();
  if (!databaseUrl) {
    throw new Error(
      "Set TOWNHAWLL_E2E_DATABASE_URL to a disposable local townhawll_e2e_*_test PostgreSQL database before running the tests.",
    );
  }
  process.env.DATABASE_URL = databaseUrl;
}
