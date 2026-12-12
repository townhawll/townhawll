import { randomUUID } from "node:crypto";
import { takeRateLimit } from "@townhawll/cache";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { createCollection, deleteCollection } from "./collections.ts";
import type { ReportInput } from "./report-contracts.ts";
import { submitReport } from "./reports.ts";
import { getTitleReviews } from "./title-reviews.ts";

vi.mock("@townhawll/cache", () => ({ takeRateLimit: vi.fn() }));

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Use a disposable local PostgreSQL test database.");
}
let db: typeof import("@townhawll/db").db;

async function member(verified = true) {
  const username = `report_${randomUUID().slice(0, 8)}`;
  const user = await db.user.create({
    data: {
      email: `${username}@example.test`,
      emailVerified: verified ? new Date() : null,
      profile: {
        create: {
          username,
          displayName: "Report fixture",
          onboardingCompletedAt: new Date(),
        },
      },
    },
    select: { id: true, emailVerified: true, status: true },
  });
  return { user: { ...user, username }, expires: "2099-01-01T00:00:00Z" };
}

async function fixture() {
  const [reporter, author] = await Promise.all([member(), member()]);
  const title = await db.title.create({
    data: {
      title: "Reporting fixture",
      slug: `report-${randomUUID()}`,
      type: "GAME",
      game: { create: {} },
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
    },
    select: { id: true },
  });
  const [review, collection] = await Promise.all([
    db.review.create({
      data: {
        titleId: title.id,
        userId: author.user.id,
        text: "Fixture review",
      },
    }),
    createCollection(db, author, {
      name: "Fixture collection",
      visibility: "PUBLIC",
    }),
  ]);
  return { reporter, author, title, review, collection };
}

describe.skipIf(!enabled)("reporting PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  beforeEach(() => {
    vi.mocked(takeRateLimit).mockReset().mockResolvedValue({
      allowed: true,
      remaining: 4,
      retryAfterSeconds: 3600,
    });
  });
  afterAll(async () => db?.$disconnect());

  it("accepts all supported targets and retains reports when content is removed", async () => {
    const { reporter, author, review, collection, title } = await fixture();
    const inputs: ReportInput[] = [
      {
        targetType: "PROFILE",
        targetId: author.user.id,
        reason: "IMPERSONATION",
      },
      {
        targetType: "REVIEW",
        targetId: review.id,
        reason: "UNMARKED_SPOILERS",
      },
      { targetType: "COLLECTION", targetId: collection.id, reason: "SPAM" },
      {
        targetType: "TITLE",
        targetId: title.id,
        reason: "INCORRECT_INFORMATION",
        explanation: "  Wrong release date.  ",
      },
    ];
    for (const input of inputs)
      expect(await submitReport(db, reporter, input)).toEqual({
        received: true,
      });

    const where = { reporterId: reporter.user.id };
    const reports = await db.report.findMany({ where });
    expect(reports).toHaveLength(4);
    expect(reports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          targetUserId: author.user.id,
          status: "PENDING",
        }),
        expect.objectContaining({ reviewId: review.id }),
        expect.objectContaining({ collectionId: collection.id }),
        expect.objectContaining({
          titleId: title.id,
          explanation: "Wrong release date.",
          reason: "INCORRECT_INFORMATION",
        }),
      ]),
    );
    const list = await getTitleReviews(db, title.id, author);
    expect(list?.items).toMatchObject([
      { id: review.id, text: "Fixture review" },
    ]);
    expect(JSON.stringify(list)).not.toContain(reporter.user.id);

    await deleteCollection(db, author, collection.id);
    await db.review.delete({ where: { id: review.id } });
    expect(
      await db.report.findFirst({
        where: { ...where, targetId: collection.id },
      }),
    ).toMatchObject({ collectionId: collection.id });
    expect(
      await db.report.findFirst({ where: { ...where, targetId: review.id } }),
    ).toMatchObject({ reviewId: null, status: "PENDING" });
  });

  it("blocks active duplicates under concurrency and accepts other reporters and new reports after resolution", async () => {
    const { reporter, title } = await fixture();
    const second = await member();
    const input = {
      targetType: "TITLE",
      targetId: title.id,
      reason: "INCORRECT_INFORMATION",
    } as const;
    const outcomes = await Promise.allSettled([
      submitReport(db, reporter, input),
      submitReport(db, reporter, input),
    ]);
    expect(
      outcomes.filter(({ status }) => status === "fulfilled"),
    ).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === "rejected");
    expect(rejected?.reason).toMatchObject({ code: "DUPLICATE" });
    await expect(submitReport(db, second, input)).resolves.toEqual({
      received: true,
    });
    const current = await db.report.findFirstOrThrow({
      where: { reporterId: reporter.user.id, targetId: title.id },
    });
    await db.report.update({
      where: { id: current.id },
      data: { status: "IN_REVIEW" },
    });
    await expect(submitReport(db, reporter, input)).rejects.toMatchObject({
      code: "DUPLICATE",
    });
    await db.report.update({
      where: { id: current.id },
      data: { status: "DISMISSED", resolvedAt: new Date() },
    });
    await expect(submitReport(db, reporter, input)).resolves.toEqual({
      received: true,
    });
    expect(
      await db.report.count({
        where: { targetType: "TITLE", targetId: title.id },
      }),
    ).toBe(3);
  });

  it("enforces authentication, eligibility, ownership, visibility and rate limits", async () => {
    const { reporter, author, review, title, collection } = await fixture();
    const unverified = await member(false);
    const reviewInput = {
      targetType: "REVIEW",
      targetId: review.id,
      reason: "SPAM",
    } as const;
    await expect(submitReport(db, null, reviewInput)).rejects.toMatchObject({
      name: "AuthenticationRequiredError",
    });
    await expect(
      submitReport(db, unverified, reviewInput),
    ).rejects.toMatchObject({ name: "EmailVerificationRequiredError" });
    for (const input of [
      reviewInput,
      { targetType: "PROFILE", targetId: author.user.id, reason: "SPAM" },
      { targetType: "COLLECTION", targetId: collection.id, reason: "SPAM" },
    ] satisfies ReportInput[]) {
      await expect(submitReport(db, author, input)).rejects.toMatchObject({
        code: "OWN_TARGET",
      });
    }

    await db.user.update({
      where: { id: reporter.user.id },
      data: { status: "RESTRICTED" },
    });
    await expect(submitReport(db, reporter, reviewInput)).rejects.toMatchObject(
      { name: "AccountUnavailableError" },
    );
    await db.user.update({
      where: { id: reporter.user.id },
      data: { status: "ACTIVE" },
    });
    const privateCollection = await createCollection(db, author, {
      name: "Private fixture",
    });
    const official = await db.collection.create({
      data: {
        name: "Official fixture",
        slug: randomUUID(),
        source: "EDITORIAL",
        publishedAt: new Date(),
      },
    });
    await db.title.update({
      where: { id: title.id },
      data: { deletedAt: new Date() },
    });
    for (const input of [
      reviewInput,
      { targetType: "REVIEW", targetId: randomUUID(), reason: "SPAM" },
      {
        targetType: "TITLE",
        targetId: title.id,
        reason: "INCORRECT_INFORMATION",
      },
      {
        targetType: "COLLECTION",
        targetId: privateCollection.id,
        reason: "SPAM",
      },
      { targetType: "COLLECTION", targetId: official.id, reason: "SPAM" },
    ] satisfies ReportInput[]) {
      await expect(submitReport(db, reporter, input)).rejects.toMatchObject({
        code: "UNAVAILABLE",
      });
    }
    await db.user.update({
      where: { id: author.user.id },
      data: { status: "SUSPENDED" },
    });
    await expect(
      submitReport(db, reporter, {
        targetType: "PROFILE",
        targetId: author.user.id,
        reason: "SPAM",
      }),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    vi.mocked(takeRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    });
    await expect(submitReport(db, reporter, reviewInput)).rejects.toMatchObject(
      { code: "RATE_LIMITED" },
    );
    expect(
      await db.report.count({ where: { reporterId: reporter.user.id } }),
    ).toBe(0);
  });

  it("validates target identifiers, target-specific reasons and explanation length before writing", async () => {
    const { reporter, title } = await fixture();
    const target = { targetType: "TITLE", targetId: title.id } as const;
    for (const input of [
      {
        ...target,
        targetId: "/invalid",
        reason: "OTHER",
        explanation: "Valid explanation",
      },
      { ...target, reason: "IMPERSONATION" },
      { ...target, reason: "OTHER", explanation: " " },
      {
        ...target,
        reason: "INCORRECT_INFORMATION",
        explanation: "x".repeat(1001),
      },
    ] satisfies ReportInput[]) {
      await expect(submitReport(db, reporter, input)).rejects.toMatchObject({
        name: "ZodError",
      });
    }
    expect(takeRateLimit).not.toHaveBeenCalled();
    await expect(
      submitReport(db, reporter, {
        ...target,
        reason: "OTHER",
        explanation: "x".repeat(1000),
      }),
    ).resolves.toEqual({ received: true });
    expect(
      await db.report.count({ where: { reporterId: reporter.user.id } }),
    ).toBe(1);
  });
});
