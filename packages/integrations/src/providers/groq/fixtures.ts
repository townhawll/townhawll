// Synthetic credentials and shared ephemeral state for tests only.
import { loadGroqEnvironment } from "@townhawll/config/groq-env";
import type { GroqCooldownStore } from "./router.ts";
export function groqConfig() {
  return loadGroqEnvironment({
    GROQ_CREDENTIALS_JSON: JSON.stringify([
      {
        id: "key-a",
        apiKey: "gsk_" + "a".repeat(35),
        organizationId: "org_a",
        projectId: "production",
        priority: 10,
      },
      {
        id: "key-b",
        apiKey: "gsk_" + "b".repeat(35),
        organizationId: "org_b",
        projectId: "production",
        priority: 20,
      },
    ]),
  });
}
export function testCooldowns(): GroqCooldownStore {
  const values = new Map<string, number>();
  return {
    read: (scopes) => Promise.resolve(scopes.map((s) => values.get(s) ?? null)),
    extend: (scope, until) => {
      values.set(scope, Math.max(until, values.get(scope) ?? 0));
      return Promise.resolve();
    },
  };
}
