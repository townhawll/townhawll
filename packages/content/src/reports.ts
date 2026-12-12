import {
  AccountUnavailableError,
  requireVerifiedUser,
} from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import { Prisma, type PrismaClient } from "@townhawll/db/runtime-client";
import { publicProfileVisibility } from "@townhawll/profile/public-profile";

import { readableCollectionWhere } from "./collections.ts";
import { publicCatalogueVisibility } from "./public-catalogue.ts";
import {
  submitReportSchema,
  type ReportInput,
  type ReportTarget,
} from "./report-contracts.ts";
import { publicReviewWhere } from "./title-reviews.ts";

type Session = Parameters<typeof requireVerifiedUser>[0];

export class ReportSubmissionError extends Error {
  override name = "ReportSubmissionError";

  constructor(
    readonly code: "UNAVAILABLE" | "OWN_TARGET" | "DUPLICATE" | "RATE_LIMITED",
    message: string,
  ) {
    super(message);
  }
}

function unavailable() {
  return new ReportSubmissionError(
    "UNAVAILABLE",
    "This item is unavailable for reporting.",
  );
}

function rejectOwnTarget(ownerId: string, reporterId: string) {
  if (ownerId === reporterId)
    throw new ReportSubmissionError(
      "OWN_TARGET",
      "You cannot report yourself or your own content.",
    );
}

async function resolveReportTarget(
  tx: Prisma.TransactionClient,
  session: Session,
  reporterId: string,
  { targetType, targetId }: ReportTarget,
): Promise<
  Pick<
    Prisma.ReportCreateManyInput,
    "targetUserId" | "reviewId" | "collectionId" | "titleId"
  >
> {
  switch (targetType) {
    case "PROFILE": {
      const row = await tx.profile.findFirst({
        where: {
          ...publicProfileVisibility,
          userId: targetId,
          username: { not: null },
          displayName: { not: null },
        },
        select: { userId: true },
      });
      if (!row) throw unavailable();
      rejectOwnTarget(row.userId, reporterId);
      return { targetUserId: row.userId };
    }
    case "REVIEW": {
      const row = await tx.review.findUnique({
        where: { id: targetId, ...publicReviewWhere },
        select: { id: true, userId: true },
      });
      if (!row) throw unavailable();
      rejectOwnTarget(row.userId, reporterId);
      return { reviewId: row.id };
    }
    case "COLLECTION": {
      const row = await tx.collection.findFirst({
        where: {
          ...readableCollectionWhere({ id: targetId }, session),
          source: "COMMUNITY",
        },
        select: { id: true, ownerId: true },
      });
      if (!row?.ownerId) throw unavailable();
      rejectOwnTarget(row.ownerId, reporterId);
      return { collectionId: row.id };
    }
    case "TITLE": {
      const row = await tx.title.findUnique({
        where: { id: targetId, ...publicCatalogueVisibility },
        select: { id: true },
      });
      if (!row) throw unavailable();
      return { titleId: row.id };
    }
  }
}

export async function submitReport(
  db: PrismaClient,
  session: Session,
  raw: ReportInput,
) {
  const { id: reporterId } = requireVerifiedUser(session);
  const input = submitReportSchema.parse(raw);
  const rate = await takeRateLimit({
    namespace: "community-report:submission",
    signal: reporterId,
    limit: 5,
    windowSeconds: 3600,
  });
  if (!rate.allowed)
    throw new ReportSubmissionError(
      "RATE_LIMITED",
      "Too many reports. Try again later.",
    );

  try {
    return await db.$transaction(async (tx) => {
      const [account] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM users WHERE id = ${reporterId}
          AND email_verified IS NOT NULL AND status = 'ACTIVE'
        FOR NO KEY UPDATE
      `;
      if (!account)
        throw new AccountUnavailableError("This account is unavailable.");

      const reference = await resolveReportTarget(
        tx,
        session,
        reporterId,
        input,
      );
      const { count } = await tx.report.createMany({
        data: {
          ...input,
          ...reference,
          reporterId,
          explanation: input.explanation || null,
        },
        skipDuplicates: true,
      });
      if (!count)
        throw new ReportSubmissionError(
          "DUPLICATE",
          "You already have an open report for this item.",
        );
      return { received: true } as const;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003"
    )
      throw unavailable();
    throw error;
  }
}
