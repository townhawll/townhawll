export const mediaRetentionMs = 30 * 24 * 60 * 60 * 1000;

export function mediaRetentionDeadline(retiredAt: Date): Date {
  return new Date(retiredAt.getTime() + mediaRetentionMs);
}

/** Cleanup eligibility is a candidate filter. A deleter must claim and recheck under the asset lock. */
export function getMediaRetentionState(
  currentVersionId: string | null,
  version: {
    id: string;
    status:
      "PENDING" | "PROCESSING" | "READY" | "FAILED" | "DELETING" | "DELETED";
    activatedAt: Date | null;
    replacedAt: Date | null;
    deleteAfter: Date | null;
  },
  now: Date,
) {
  if (currentVersionId === version.id)
    return {
      state: "ACTIVE",
      expiresAt: null,
      canRollback: false,
      cleanupCandidate: false,
    } as const;
  if (version.status !== "READY")
    return {
      state: version.status,
      expiresAt: null,
      canRollback: false,
      cleanupCandidate: false,
    } as const;
  if (!version.activatedAt || !version.replacedAt)
    return {
      state:
        !version.activatedAt && !version.replacedAt ? "PREPARED" : "UNRETAINED",
      expiresAt: null,
      canRollback: false,
      cleanupCandidate: false,
    } as const;

  // Versions retired before deadlines were recorded still get their original window.
  const expiresAt =
    version.deleteAfter ?? mediaRetentionDeadline(version.replacedAt);
  return expiresAt.getTime() <= now.getTime()
    ? ({
        state: "EXPIRED",
        expiresAt,
        canRollback: false,
        cleanupCandidate: true,
      } as const)
    : ({
        state: "RETAINED",
        expiresAt,
        canRollback: true,
        cleanupCandidate: false,
      } as const);
}
