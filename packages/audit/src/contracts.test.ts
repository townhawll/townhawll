import { describe, expect, it } from "vitest";
import { prepareAuditEvent } from "./contracts.ts";

const event = {
  actorId: "staff-123",
  actorRoles: ["CONTENT_EDITOR"],
  action: "catalogue.import.requested",
  targetType: "catalogueImport",
  targetId: "operation-123",
  result: "SUCCESS",
  changes: { status: { before: null, after: "PENDING" } },
  requestId: "request-123",
};
describe("safe audit records", () => {
  it("redacts recognizable credentials pasted into a required reason", () => {
    const { reason } = prepareAuditEvent({
      ...event,
      action: "system.catalogue_media.pause_changed",
      reason:
        'Investigation notes: Bearer fixture-access-token password="fixture pass" postgres://abc:fixture-secret@localhost otp=123456',
    });
    expect(reason).toBe(
      "Investigation notes: Bearer [Redacted] password=[Redacted] postgres://[Redacted]@localhost otp=[Redacted]",
    );
  });
  it("accepts safe evidence and deduplicates effective roles", () => {
    expect(
      prepareAuditEvent({ ...event, actorRoles: ["OWNER", "OWNER"] })
        .actorRoles,
    ).toEqual(["OWNER"]);
  });
  it("rejects arbitrary raw before/after payloads and credential fields", () => {
    expect(() =>
      prepareAuditEvent({
        ...event,
        changes: { requestBody: { password: "private" } },
      }),
    ).toThrow("Invalid safe audit event.");
    expect(() => prepareAuditEvent({ ...event, password: "private" })).toThrow(
      "Invalid safe audit event.",
    );
    expect(() =>
      prepareAuditEvent({
        ...event,
        changes: {
          status: { before: null, after: { access_token: "private" } },
        },
      }),
    ).toThrow();
  });
  it("requires reasons for privileged actions and validates identifiers", () => {
    expect(() =>
      prepareAuditEvent({ ...event, action: "staff.role.changed" }),
    ).toThrow("requires a reason");
    expect(
      prepareAuditEvent({
        ...event,
        action: "staff.role.changed",
        reason: "Explicit approved staff change",
      }).reason,
    ).toBeDefined();
    expect(() =>
      prepareAuditEvent({ ...event, requestId: "bad\nrequest" }),
    ).toThrow();
    expect(() =>
      prepareAuditEvent({ ...event, actorRoles: ["SUPERADMIN"] }),
    ).toThrow();
  });
});

describe("extensible typed admin changes", () => {
  it("accepts new namespaced actions with validated payloads without a database action enum", () => {
    for (const action of [
      "catalogue.taxonomy.updated",
      "catalogue.title.keywords_changed",
      "catalogue.person.updated",
    ]) {
      const result = prepareAuditEvent({
        actorId: "staff_id",
        actorRoles: ["ADMIN"],
        action,
        targetType: "taxonomyKeyword",
        targetId: "keyword_id",
        result: "SUCCESS",
        requestId: "request_123",
        changes: {
          taxonomyName: { before: "Old", after: "New" },
          keywordIds: { before: [], after: ["keywords:custom-new-term"] },
        },
      });
      expect(result.action).toBe(action);
    }
  });
  it("rejects unvalidated payload keys, unsafe values and oversized definitions", () => {
    const event = {
      actorId: "staff_id",
      actorRoles: ["ADMIN"],
      action: "catalogue.taxonomy.updated",
      targetType: "taxonomyKeyword",
      targetId: "keyword_id",
      result: "SUCCESS",
      requestId: "request_123",
    };
    expect(() =>
      prepareAuditEvent({
        ...event,
        changes: { rawProviderPayload: { secret: "private" } },
      }),
    ).toThrow();
    expect(() =>
      prepareAuditEvent({
        ...event,
        changes: {
          taxonomyDefinition: { before: null, after: "x".repeat(4001) },
        },
      }),
    ).toThrow();
  });
});
