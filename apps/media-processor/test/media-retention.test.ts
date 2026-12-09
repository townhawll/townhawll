import { describe, expect, it } from "vitest";

import {
  getMediaRetentionState,
  mediaRetentionDeadline,
} from "../src/media-retention.js";

const retiredAt = new Date("2026-03-08T10:00:00.000Z");
const expiresAt = new Date("2026-04-07T10:00:00.000Z");
const version = {
  id: "version1",
  status: "READY",
  activatedAt: new Date(0),
  replacedAt: retiredAt,
  deleteAfter: expiresAt,
} as const;

describe("catalogue media retention", () => {
  it("retains a retired version for exactly 30 UTC days", () => {
    expect(mediaRetentionDeadline(retiredAt)).toEqual(expiresAt);
    expect(
      getMediaRetentionState(
        "other",
        { ...version, deleteAfter: null },
        expiresAt,
      ).expiresAt,
    ).toEqual(expiresAt);
  });

  it.each([
    [-1, "RETAINED", true, false],
    [0, "EXPIRED", false, true],
    [1, "EXPIRED", false, true],
  ])(
    "evaluates eligibility %i ms from expiry",
    (offset, state, canRollback, cleanupCandidate) => {
      expect(
        getMediaRetentionState(
          "other",
          version,
          new Date(expiresAt.getTime() + offset),
        ),
      ).toMatchObject({
        state,
        canRollback,
        cleanupCandidate,
      });
    },
  );

  it("protects a current version even if a stale expiry was left on it", () => {
    expect(
      getMediaRetentionState(version.id, version, expiresAt),
    ).toMatchObject({
      state: "ACTIVE",
      expiresAt: null,
      canRollback: false,
      cleanupCandidate: false,
    });
  });

  it.each(["PENDING", "PROCESSING", "FAILED", "READY"] as const)(
    "excludes never-activated %s versions from retention cleanup",
    (status) => {
      expect(
        getMediaRetentionState(
          "other",
          {
            ...version,
            status,
            activatedAt: null,
            replacedAt: null,
            deleteAfter: null,
          },
          expiresAt,
        ),
      ).toMatchObject({
        state: status === "READY" ? "PREPARED" : status,
        canRollback: false,
        cleanupCandidate: false,
      });
    },
  );
});
