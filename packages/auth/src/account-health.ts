import { takeRateLimit } from "@townhawll/cache";
import {
  accountStatusSelect,
  activeSanctions,
  effectiveAccountStatus,
  enforcementState,
} from "@townhawll/db/account-enforcement";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { z } from "zod";

import { AccountUnavailableError, requireVerifiedUser } from "./guards.ts";
import { forgotPasswordSchema } from "./password-reset.ts";
import { createAuthToken, hashAuthToken } from "./tokens.ts";

const pageSize = 15;
const suspensionPrefix = "suspension-status:";
const statusCodeLifetime = 15 * 60 * 1000;
const codeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{43}$/);
const selectAction = {
  id: true,
  type: true,
  userFacingReason: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
} satisfies Prisma.ModerationActionSelect;
const orderBy = [
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.ModerationActionOrderByWithRelationInput[];

export const suspensionEmailSchema = forgotPasswordSchema.shape.email;

function presentAction(
  action: Prisma.ModerationActionGetPayload<{ select: typeof selectAction }>,
  now: Date,
) {
  return { ...action, status: enforcementState(action, now) };
}

export type AccountHealthAction = ReturnType<typeof presentAction>;

export async function readMyAccountHealth(
  db: PrismaClient,
  session: Parameters<typeof requireVerifiedUser>[0],
  rawPage = 1,
) {
  const { id } = requireVerifiedUser(session);
  const page = z.number().int().min(1).max(100_000).parse(rawPage);
  return db.$transaction(
    async (tx) => {
      const now = new Date();
      const user = await tx.user.findUnique({
        where: { id, emailVerified: { not: null } },
        select: accountStatusSelect(now),
      });
      const effective = user && effectiveAccountStatus(user);
      if (effective !== "ACTIVE" && effective !== "RESTRICTED")
        throw new AccountUnavailableError("This account is unavailable.");
      const accountAction = { targetUserId: id };
      const history = { OR: [accountAction, { affectedUserId: id }] };
      const active = await tx.moderationAction.findMany({
        where: { ...accountAction, ...activeSanctions(now) },
        select: selectAction,
        orderBy,
      });
      const total = await tx.moderationAction.count({ where: history });
      const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
      const rows = await tx.moderationAction.findMany({
        where: history,
        select: selectAction,
        orderBy,
        skip: (current - 1) * pageSize,
        take: pageSize,
      });
      const warning =
        effective === "ACTIVE" &&
        (await tx.moderationAction.findFirst({
          where: { ...accountAction, type: "WARN", revokedAt: null },
          select: { id: true },
        }));
      return {
        standing:
          effective === "RESTRICTED"
            ? "restricted"
            : warning
              ? "warning"
              : "good",
        active: active.map((action) => presentAction(action, now)),
        history: rows.map((action) => presentAction(action, now)),
        total,
        page: current,
        pageSize,
      } as const;
    },
    { isolationLevel: "RepeatableRead" },
  );
}

function isSuspended(status: ReturnType<typeof effectiveAccountStatus>) {
  return status === "BANNED" || status === "SUSPENDED";
}

function suspensionIdentifier(id: string, email: string) {
  return `${suspensionPrefix}${id}:${hashAuthToken(email)}`;
}

export async function issueSuspensionCode(
  db: PrismaClient,
  rawEmail: string,
  ip: string,
) {
  const email = suspensionEmailSchema.parse(rawEmail);
  const policy = { namespace: "suspension-status:issue", windowSeconds: 900 };
  const limits = await Promise.all([
    takeRateLimit({ ...policy, signal: `ip:${ip}`, limit: 10 }),
    takeRateLimit({ ...policy, signal: `email:${email}`, limit: 3 }),
  ]);
  if (limits.some(({ allowed }) => !allowed)) return null;
  const user = await db.user.findUnique({
    where: { email, emailVerified: { not: null } },
    select: { id: true, email: true, ...accountStatusSelect() },
  });
  if (!user || !isSuspended(effectiveAccountStatus(user))) return null;
  const { token } = createAuthToken();
  const tokenHash = hashAuthToken(`${suspensionPrefix}${token}`);
  const identifier = suspensionIdentifier(user.id, user.email);
  const now = new Date();
  await db.verificationToken.deleteMany({
    where: { identifier, expires: { lte: now } },
  });
  await db.verificationToken.create({
    data: {
      identifier,
      token: tokenHash,
      expires: new Date(now.getTime() + statusCodeLifetime),
    },
  });
  return { email: user.email, code: token, tokenHash };
}

export async function readSuspensionWithCode(
  db: PrismaClient,
  rawCode: string,
  ip: string,
) {
  const code = codeSchema.safeParse(rawCode);
  if (!code.success) return null;
  const limit = await takeRateLimit({
    namespace: "suspension-status:read",
    signal: ip,
    limit: 15,
    windowSeconds: 900,
  });
  if (!limit.allowed) return null;
  const token = hashAuthToken(`${suspensionPrefix}${code.data}`);
  return db.$transaction(
    async (tx) => {
      const now = new Date();
      const where = {
        token,
        identifier: { startsWith: suspensionPrefix },
        expires: { gt: now },
      };
      const proof = await tx.verificationToken.findUnique({
        where,
        select: { identifier: true },
      });
      if (!proof) return null;
      const userId = proof.identifier.split(":")[1];
      if (
        !userId ||
        (await tx.verificationToken.deleteMany({ where })).count !== 1
      )
        return null;
      const user = await tx.user.findUnique({
        where: { id: userId, emailVerified: { not: null } },
        select: {
          email: true,
          status: true,
          moderationTargetActions: {
            where: activeSanctions(now),
            select: selectAction,
            orderBy,
          },
        },
      });
      if (
        !user ||
        proof.identifier !== suspensionIdentifier(userId, user.email)
      )
        return null;
      if (!isSuspended(effectiveAccountStatus(user)))
        return { standing: "ended", active: [] } as const;
      const active = user.moderationTargetActions.filter(
        ({ type }) => type === "BAN",
      );
      const indefinite =
        user.status === "SUSPENDED" ||
        user.status === "BANNED" ||
        active.some(({ expiresAt }) => !expiresAt);
      return {
        standing: indefinite ? "permanent" : "temporary",
        active: active.map((action) => presentAction(action, now)),
      } as const;
    },
    { isolationLevel: "ReadCommitted" },
  );
}
