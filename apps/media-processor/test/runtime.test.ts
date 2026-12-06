import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

it("loads native Sharp in Node and round-trips a transparent image", () => {
  const entry = fileURLToPath(
    new URL("../src/check-runtime.ts", import.meta.url),
  );
  const output = execFileSync(process.execPath, [entry], {
    encoding: "utf8",
    env: { ...process.env, LOG_LEVEL: "info" },
  });

  expect(output).toContain('"event":"media.runtime.ready"');
  expect(output).toContain('"service":"media-processor"');
});
