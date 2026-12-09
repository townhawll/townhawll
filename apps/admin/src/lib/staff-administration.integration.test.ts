import { randomUUID } from "node:crypto";
import { appendAuditEvent } from "@townhawll/audit/server";
import {
  getEffectivePermissions,
  type ALL_STAFF_ROLES,
} from "@townhawll/auth/permissions";
import { createStaffAdministration } from "@townhawll/auth/staff-administration";
import { getStaffAccessBySessionToken } from "@townhawll/auth/staff-context";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const database = URL.parse(process.env.DATABASE_URL ?? "");
  if (
    !database ||
    !["127.0.0.1", "localhost", "[::1]"].includes(database.hostname) ||
    !database.pathname.endsWith("_test")
  )
    throw new Error(
      "Staff administration tests require a disposable local PostgreSQL *_test database.",
    );
}
type Role = (typeof ALL_STAFF_ROLES)[number];
let db: typeof import("../../../../packages/db/src/client").db;
let service: Awaited<ReturnType<typeof createStaffAdministration>>;
let owner: string;

async function account(roles: Role[] = [], verified = true) {
  const key = randomUUID();
  return db.user.create({
    data: {
      name: `Staff fixture ${key}`,
      email: `${key}@example.test`,
      emailVerified: verified ? new Date() : null,
      staffRoleAssignments: { create: roles.map((role) => ({ role })) },
    },
  });
}

const change = (
  actor: string,
  userId: string,
  expectedRoles: Role[],
  roles: Role[],
) =>
  service.change(
    actor,
    {
      userId,
      expectedRoles,
      roles,
      confirmed: true,
    },
    randomUUID(),
  );

describe.skipIf(!enabled)("staff management against local PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("../../../../packages/db/src/client"));
    service = await createStaffAdministration(appendAuditEvent);
    owner = (await account(["OWNER"])).id;
  });
  afterAll(() => db?.$disconnect());

  it("filters staff and eligible accounts and rejects unauthorized access or privilege escalation", async () => {
    const admin = await account(["ADMIN"]);
    const technical = await account(["TECHNICAL_ADMIN"]);
    const candidate = await account();
    const unverified = await account([], false);
    const actor = { userId: admin.id, roles: ["ADMIN"] as const };

    await expect(
      service.list({ userId: technical.id, roles: ["TECHNICAL_ADMIN"] }, {}),
    ).rejects.toThrow();
    await expect(
      change(candidate.id, candidate.id, [], ["OWNER"]),
    ).resolves.toBe("forbidden");
    await expect(change(admin.id, candidate.id, [], ["OWNER"])).resolves.toBe(
      "forbidden",
    );
    await expect(
      change(admin.id, technical.id, ["TECHNICAL_ADMIN"], []),
    ).resolves.toBe("forbidden");
    await expect(change(owner, unverified.id, [], ["MODERATOR"])).resolves.toBe(
      "ineligible",
    );
    const denied = await db.adminAuditEvent.findFirstOrThrow({
      where: { actorId: admin.id, targetId: candidate.id, result: "DENIED" },
    });
    expect(denied.changes).toEqual({});
    expect(
      (await service.list(actor, { view: "users", q: unverified.email })).total,
    ).toBe(0);
    expect(
      (
        await service.list(actor, { view: "users", q: candidate.email })
      ).users.map(({ id }) => id),
    ).toEqual([candidate.id]);
    expect(
      (
        await service.list(actor, {
          role: "TECHNICAL_ADMIN",
          q: technical.email,
        })
      ).total,
    ).toBe(1);
    expect(
      (await service.list(actor, { role: "MODERATOR", q: technical.email }))
        .total,
    ).toBe(0);
    expect(
      await db.staffRoleAssignment.count({ where: { userId: candidate.id } }),
    ).toBe(0);
  });

  it("updates and revokes the permissions of an existing session and records the role changes", async () => {
    const admin = await account(["ADMIN"]);
    const person = await account();
    const sessionToken = randomUUID();
    await db.session.create({
      data: {
        userId: person.id,
        sessionToken,
        expires: new Date(Date.now() + 60_000),
      },
    });
    const access = () => getStaffAccessBySessionToken(sessionToken);
    await expect(access()).resolves.toEqual({
      status: "forbidden",
      reason: "roles",
    });
    await expect(
      change(admin.id, person.id, [], ["CONTENT_EDITOR"]),
    ).resolves.toBe("updated");
    await expect(access()).resolves.toMatchObject({
      status: "authorized",
      staff: { roles: ["CONTENT_EDITOR"] },
    });
    await expect(change(admin.id, person.id, [], ["MODERATOR"])).resolves.toBe(
      "conflict",
    );
    await expect(
      service.change(
        admin.id,
        {
          userId: person.id,
          expectedRoles: ["CONTENT_EDITOR"],
          roles: [],
          confirmed: false,
        },
        randomUUID(),
      ),
    ).resolves.toBe("invalid");
    await expect(
      change(
        admin.id,
        person.id,
        ["CONTENT_EDITOR"],
        ["CONTENT_EDITOR", "MODERATOR"],
      ),
    ).resolves.toBe("updated");
    await expect(access()).resolves.toMatchObject({
      status: "authorized",
      staff: {
        permissions: getEffectivePermissions(["CONTENT_EDITOR", "MODERATOR"]),
      },
    });
    await expect(
      change(admin.id, person.id, ["CONTENT_EDITOR", "MODERATOR"], []),
    ).resolves.toBe("revoked");
    await expect(access()).resolves.toEqual({
      status: "forbidden",
      reason: "roles",
    });
    expect(await db.session.count({ where: { sessionToken } })).toBe(1);
    const events = await db.adminAuditEvent.findMany({
      where: { actorId: admin.id, targetId: person.id, result: "SUCCESS" },
    });
    expect(events.map(({ action }) => action).sort()).toEqual([
      "staff.access.granted",
      "staff.access.revoked",
      "staff.roles.updated",
    ]);
    expect(
      events.every(({ reason }) => reason === "Staff role management."),
    ).toBe(true);
    expect(
      events.find(({ action }) => action === "staff.access.revoked")?.changes,
    ).toEqual({
      roles: { before: ["CONTENT_EDITOR", "MODERATOR"], after: [] },
    });
  });

  it("rolls back role writes if the real audit write cannot be recorded", async () => {
    const person = await account();
    await expect(
      service.change(
        owner,
        {
          userId: person.id,
          expectedRoles: [],
          roles: ["ADMIN"],
          confirmed: true,
        },
        "invalid",
      ),
    ).rejects.toThrow("Invalid safe audit event.");
    expect(
      await db.staffRoleAssignment.count({ where: { userId: person.id } }),
    ).toBe(0);
  });

  it("preserves a verified active Owner when two Owners concurrently revoke their own roles", async () => {
    const other = await account();
    await expect(change(owner, other.id, [], ["OWNER"])).resolves.toBe(
      "updated",
    );
    const results = await Promise.all([
      change(owner, owner, ["OWNER"], []),
      change(other.id, other.id, ["OWNER"], []),
    ]);
    expect(results.sort()).toEqual(["last-owner", "revoked"]);
    const surviving = await db.staffRoleAssignment.findMany({
      where: {
        userId: { in: [owner, other.id] },
        role: "OWNER",
        user: { status: "ACTIVE", emailVerified: { not: null } },
      },
    });
    expect(surviving).toHaveLength(1);
    const id = surviving[0]!.userId;
    await expect(change(id, id, ["OWNER"], [])).resolves.toBe("last-owner");
  });
});
