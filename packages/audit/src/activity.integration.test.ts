import { describe, expect, it } from "vitest";
import type { StaffRole } from "@townhawll/db";
import { listActivity, readActivity } from "./activity.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = URL.parse(process.env.DATABASE_URL ?? "");
  if (
    !url ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Audit integration tests require a local *_test database.");
}

const staff = {
  roles: ["TECHNICAL_ADMIN"] as const satisfies readonly StaffRole[],
};
const denied = {
  roles: ["CONTENT_EDITOR"] as const satisfies readonly StaffRole[],
};

it("checks permission before querying activity or resolving an event", async () => {
  await expect(listActivity(denied, {})).rejects.toThrow();
  await expect(readActivity(denied, "event-123")).rejects.toThrow();
  await expect(readActivity(staff, "../event")).resolves.toBeNull();
});

describe.skipIf(!enabled)("activity in PostgreSQL", () => {
  it("filters, paginates, orders ties and hides unsupported change payloads", async () => {
    const { db } = await import("@townhawll/db");
    const suffix = crypto.randomUUID();
    const actor = await db.user.create({
      data: {
        name: `Audit Fixture ${suffix}`,
        email: `audit-${suffix}@example.invalid`,
      },
    });
    const events = Array.from({ length: 26 }, (_, index) => ({
      id: `event-${suffix}-${String(index).padStart(2, "0")}`,
      actorId: actor.id,
      actorRoles: ["TECHNICAL_ADMIN"] as StaffRole[],
      action: "catalogue.import.fixture",
      targetType: "catalogueImport",
      targetId: `target-${suffix}`,
      result: "SUCCESS" as const,
      requestId: `request-${suffix}`,
      createdAt: new Date("2026-09-01T00:00:00Z"),
      reason: index
        ? null
        : "Legacy reason with password=fixture-sensitive-value",
      changes: index
        ? { status: { before: "PENDING", after: "SUCCEEDED" } }
        : { token: "fixture-sensitive-value" },
    }));
    await db.adminAuditEvent.createMany({ data: events });
    const filters = {
      q: actor.name,
      result: "SUCCESS",
      targetType: "catalogueImport",
    };
    const first = await listActivity(staff, filters);
    expect(first).toMatchObject({ page: 1, pages: 2, total: 26 });
    expect(first.events[0]?.id).toBe(events[25]?.id);
    expect(first.events[0]?.actor).toEqual({ name: actor.name });
    const second = await listActivity(staff, { ...filters, page: "2" });
    expect(second.events.map((event) => event.id)).toEqual([events[0]!.id]);
    expect(
      (await listActivity(staff, { ...filters, sort: "oldest" }, "recent"))
        .events[0]?.id,
    ).toBe(events[0]?.id);
    expect(
      (await listActivity(staff, { ...filters, result: "DENIED" })).total,
    ).toBe(0);
    expect(
      (await listActivity(staff, { ...filters, q: `target-${suffix}%` })).total,
    ).toBe(0);
    expect(await readActivity(staff, events[0]!.id)).toMatchObject({
      changes: null,
      reason: "Legacy reason with password=[Redacted]",
    });
    expect(await readActivity(staff, events[1]!.id)).toMatchObject({
      changes: events[1]!.changes,
    });
  });
});
