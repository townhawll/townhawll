import type {
  AccountStatus,
  ModerationActionType,
  Prisma,
} from "../generated/prisma/client.ts";

export function enforcementState(
  action: {
    type: ModerationActionType;
    revokedAt: Date | null;
    expiresAt: Date | null;
  },
  now = new Date(),
): "ACTIVE" | "RECORDED" | "EXPIRED" | "REVOKED" {
  if (action.revokedAt) return "REVOKED";
  if (action.expiresAt && action.expiresAt <= now) return "EXPIRED";
  return action.type === "WARN" ? "RECORDED" : "ACTIVE";
}

export function activeSanctions(now = new Date()) {
  return {
    type: { in: ["BAN", "RESTRICT"] },
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  } satisfies Prisma.ModerationActionWhereInput;
}

export function publicAccountWhere(now = new Date()) {
  return {
    status: { in: ["ACTIVE", "RESTRICTED"] },
    moderationTargetActions: { none: { ...activeSanctions(now), type: "BAN" } },
  } satisfies Prisma.UserWhereInput;
}

export function accountStatusSelect(now = new Date()) {
  return {
    status: true,
    moderationTargetActions: {
      where: activeSanctions(now),
      distinct: ["type"],
      select: { type: true },
    },
  } satisfies Prisma.UserSelect;
}

export function effectiveAccountStatus(
  user: Prisma.UserGetPayload<{
    select: ReturnType<typeof accountStatusSelect>;
  }>,
): AccountStatus {
  if (user.status !== "ACTIVE" && user.status !== "RESTRICTED")
    return user.status;
  if (user.moderationTargetActions.some(({ type }) => type === "BAN"))
    return "BANNED";
  if (user.moderationTargetActions.some(({ type }) => type === "RESTRICT"))
    return "RESTRICTED";
  return user.status;
}
