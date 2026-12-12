import {
  accountStatusSelect,
  effectiveAccountStatus,
} from "@townhawll/db/account-enforcement";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";

import { AccountUnavailableError } from "./guards.ts";

export async function readEffectiveAccountStatus(
  db: Pick<PrismaClient, "user">,
  userId: string,
) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: accountStatusSelect(),
  });
  return user ? effectiveAccountStatus(user) : "DELETED";
}

export async function lockVerifiedAccount(
  tx: Prisma.TransactionClient,
  userId: string,
  policy: "account" | "community" | "legacy-cleanup" = "account",
) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR NO KEY UPDATE`;
  const user = await tx.user.findUnique({
    where: { id: userId, emailVerified: { not: null } },
    select: accountStatusSelect(),
  });
  const status = user && effectiveAccountStatus(user);
  if (status !== "ACTIVE" && status !== "RESTRICTED")
    throw new AccountUnavailableError("This account is unavailable.");
  if (
    status === "RESTRICTED" &&
    policy !== "account" &&
    (policy === "community" ||
      user?.moderationTargetActions.some(({ type }) => type === "RESTRICT"))
  )
    throw new AccountUnavailableError("This account is unavailable.");
  return status;
}
