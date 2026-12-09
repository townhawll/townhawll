import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createGroqRouter } from "./router.ts";
import { groqConfig } from "./fixtures.ts";
import { getConnectedClient } from "../../../../cache/src/client.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.REDIS_URL ?? "");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw new Error("Cooldown tests require disposable local Redis.");
}
describe.skipIf(!enabled)("shared Redis Groq cooldowns", () => {
  afterAll(async () => {
    if (enabled) await (await getConnectedClient()).quit();
  });
  it("shares organization blocks across routers, never shortens a concurrent block and recovers after expiry", async () => {
    const c = groqConfig();
    c.credentials.forEach((entry) => {
      entry.organizationId = `test_${randomUUID().replaceAll("-", "")}`;
    });
    const first = createGroqRouter(c.credentials),
      second = createGroqRouter(c.credentials);
    const now = Date.now(),
      cooldown = {
        scope: "ORGANIZATION" as const,
        until: new Date(now + 1500).toISOString(),
        resetRequestsAt: null,
        resetTokensAt: null,
      };
    await Promise.all([
      first.block(c.credentials[0]!, cooldown),
      second.block(c.credentials[0]!, {
        ...cooldown,
        until: new Date(now + 100).toISOString(),
      }),
    ]);
    expect((await second.select()).id).toBe("key-b");
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect(
      first.select({ credentialIds: ["key-a"] }),
    ).rejects.toMatchObject({ code: "NO_ELIGIBLE_CREDENTIAL" });
    await new Promise((resolve) => setTimeout(resolve, 1400));
    expect((await second.select()).id).toBe("key-a");
  });
});
