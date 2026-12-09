import {
  readProviderCooldowns,
  extendProviderCooldown,
} from "@townhawll/cache/cooldowns";
import {
  groqRoutingPolicySchema,
  type GroqCredentialMetadata,
  type GroqCredential,
  type GroqRoutingPolicy,
} from "@townhawll/config/groq-env";
import { GroqError, type GroqCooldown } from "./contracts.ts";

export interface GroqCooldownStore {
  read(scopes: readonly string[]): Promise<(number | null)[]>;
  extend(scope: string, until: number): Promise<void>;
}
const sharedCooldowns: GroqCooldownStore = {
  read: readProviderCooldowns,
  extend: extendProviderCooldown,
};
export function eligibleGroqCredentials<T extends GroqCredentialMetadata>(
  credentials: readonly T[],
  policy: GroqRoutingPolicy,
): T[] {
  return credentials
    .filter(
      (c) =>
        c.enabled &&
        (!policy.credentialIds || policy.credentialIds.includes(c.id)) &&
        (!c.workloads.length ||
          (!!policy.workload && c.workloads.includes(policy.workload))),
    )
    .sort(
      (a, b) =>
        a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}
function scopeKeys(c: GroqCredentialMetadata) {
  return [
    JSON.stringify(["groq", "organization", c.organizationId]),
    ...(c.projectId
      ? [JSON.stringify(["groq", "project", c.organizationId, c.projectId])]
      : []),
    JSON.stringify([
      "groq",
      "credential",
      c.organizationId,
      c.projectId ?? null,
      c.id,
    ]),
  ];
}
export function createGroqRouter(
  credentials: readonly GroqCredential[],
  store: GroqCooldownStore = sharedCooldowns,
  now = Date.now,
) {
  async function availability(candidates: readonly GroqCredential[]) {
    try {
      const scopes = [...new Set(candidates.flatMap(scopeKeys))],
        values = await store.read(scopes);
      return candidates.map((credential) => ({
        credential,
        until: Math.max(
          0,
          ...scopeKeys(credential).map((k) => values[scopes.indexOf(k)] ?? 0),
        ),
      }));
    } catch {
      throw new GroqError("ROUTING_UNAVAILABLE", true);
    }
  }
  return {
    async select(raw: GroqRoutingPolicy = {}) {
      const policy = groqRoutingPolicySchema.safeParse(raw);
      if (
        !policy.success ||
        policy.data.credentialIds?.some(
          (id) => !credentials.some((c) => c.id === id),
        )
      )
        throw new GroqError("CONFIGURATION");
      const candidates = eligibleGroqCredentials(credentials, policy.data),
        states = await availability(candidates);
      const selected = states.find((s) => s.until <= now());
      if (selected) return selected.credential;
      const earliest = states.length
        ? Math.min(...states.map((s) => s.until))
        : null;
      throw new GroqError(
        "NO_ELIGIBLE_CREDENTIAL",
        earliest !== null,
        earliest === null ? null : Math.max(0, earliest - now()),
      );
    },
    async assertAvailable(credential: GroqCredential) {
      const state = (await availability([credential]))[0]!;
      if (state.until > now())
        throw new GroqError(
          "NO_ELIGIBLE_CREDENTIAL",
          true,
          state.until - now(),
        );
    },
    async block(credential: GroqCredentialMetadata, cooldown: GroqCooldown) {
      const keys = scopeKeys(credential);
      const scope =
        cooldown.scope === "ORGANIZATION"
          ? keys[0]!
          : cooldown.scope === "PROJECT" && credential.projectId
            ? keys[1]!
            : keys[keys.length - 1]!;
      try {
        await store.extend(scope, Date.parse(cooldown.until));
      } catch {
        throw new GroqError("ROUTING_UNAVAILABLE", true);
      }
    },
  };
}
