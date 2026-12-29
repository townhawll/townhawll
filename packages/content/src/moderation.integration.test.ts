import * as audit from "@townhawll/audit/server";
import { randomUUID } from "node:crypto";
import { readEffectiveAccountStatus } from "@townhawll/auth/account-enforcement";
import {
  issueSuspensionCode,
  readMyAccountHealth,
  readSuspensionWithCode,
} from "@townhawll/auth/account-health";
import { verifyEmailToken } from "@townhawll/auth/signup";
import { getEffectivePermissions } from "@townhawll/auth/permissions";
import {
  hasBlockedUser,
  listBlockedUsers,
  setUserBlock,
} from "@townhawll/auth/user-blocking";
import {
  getStaffAccessBySessionToken,
  type StaffContext,
} from "@townhawll/auth/staff-context";
import { takeRateLimit } from "@townhawll/cache";
import * as notificationDelivery from "@townhawll/db/notification-delivery";
import { hasBlockingRelationship } from "@townhawll/db/user-blocking";
import {
  getPublicProfileByUsername,
  searchPublicProfiles,
} from "@townhawll/profile/public-profile";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { getAudiencePulse, setTitleRating } from "./audience-pulse.ts";
import { readCollectionCover } from "./collection-covers.ts";
import {
  getCollectionCard,
  listBookmarkedCollections,
  listPublicCollections,
  searchPublicCollections,
} from "./collection-discovery.ts";
import {
  setCollectionBookmark,
  setCollectionLike,
} from "./collection-engagement.ts";
import { listCollectionItems } from "./collection-items.ts";
import {
  createCollection,
  deleteCollection,
  updateCollection,
} from "./collections.ts";
import {
  applyModerationAction,
  getModerationReport,
  listModerationActions,
  listEnforcementHistory,
  listModerationReports,
  listRelatedModerationReports,
  revokeModerationAction,
  updateModerationReport,
} from "./moderation.ts";
import { getProfileActivity } from "./profile-activity.ts";
import { submitReport } from "./reports.ts";
import {
  createTitleReview,
  getReviewHelpfulState,
  getTitleReviews,
  getViewerTitleReview,
  revealTitleReview,
  setReviewHelpfulVote,
} from "./title-reviews.ts";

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
const reason = "Verified moderation fixture.";

async function member() {
  const username = `mod_${randomUUID().slice(0, 8)}`;
  const token = randomUUID();
  const user = await db.user.create({
    data: {
      email: `${username}@example.test`,
      emailVerified: new Date(),
      profile: {
        create: {
          username,
          displayName: username,
          onboardingCompletedAt: new Date(),
        },
      },
      sessions: {
        create: {
          sessionToken: token,
          expires: new Date(Date.now() + 3_600_000),
        },
      },
    },
    select: { id: true, email: true, emailVerified: true, status: true },
  });
  return {
    user: { ...user, username },
    expires: "2099-01-01T00:00:00Z",
    token,
  };
}

async function staff(role: StaffContext["roles"][number]) {
  const { user, token } = await member();
  await db.staffRoleAssignment.create({ data: { userId: user.id, role } });
  const context: StaffContext = {
    accountStatus: "ACTIVE",
    email: user.email,
    userId: user.id,
    name: null,
    username: user.username,
    roles: [role],
    permissions: getEffectivePermissions([role]),
  };
  return { context, token };
}

async function fixture() {
  const marker = randomUUID();
  const [author, reporter, actor] = await Promise.all([
    member(),
    member(),
    staff("MODERATOR"),
  ]);
  const title = await db.title.create({
    data: {
      title: "Moderation fixture",
      primaryReleaseDate: new Date("2000-01-01"),
      slug: `moderation-${marker}`,
      type: "GAME",
      game: { create: {} },
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
    },
  });
  const review = await db.review.create({
    data: {
      userId: author.user.id,
      titleId: title.id,
      text: "Moderation review",
    },
  });
  const collection = await createCollection(db, author, {
    name: marker,
    visibility: "PUBLIC",
  });
  return {
    author,
    reporter,
    moderator: actor.context,
    title,
    review,
    collection,
    marker,
  };
}

function future() {
  return new Date(Date.now() + 3_600_000);
}

describe.skipIf(!enabled)("moderation enforcement PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  beforeEach(() => {
    vi.mocked(takeRateLimit).mockReset().mockResolvedValue({
      allowed: true,
      remaining: 4,
      retryAfterSeconds: 60,
    });
  });
  afterAll(async () => db?.$disconnect());

  it("notifies review and community collection owners only for new likes, without replay after clearing", async () => {
    const { author, reporter, review, collection } = await fixture();
    const recipientId = author.user.id;
    const actorId = reporter.user.id;
    const reviewLike = { reviewId: review.id, enabled: true };
    const collectionLike = { collectionId: collection.id, enabled: true };
    await expect(setReviewHelpfulVote(db, author, reviewLike)).rejects.toThrow(
      "own review",
    );
    await expect(setCollectionLike(db, author, collectionLike)).rejects.toThrow(
      "own collection",
    );
    await setCollectionBookmark(db, reporter, collectionLike);
    const editorial = await db.collection.create({
      data: {
        name: "Official notification fixture",
        slug: randomUUID(),
        source: "EDITORIAL",
        visibility: "PRIVATE",
        publishedAt: new Date(),
      },
    });
    try {
      await setCollectionLike(db, reporter, {
        collectionId: editorial.id,
        enabled: true,
      });
      expect(
        await db.notification.count({ where: { collectionId: editorial.id } }),
      ).toBe(0);
    } finally {
      await db.collection.delete({ where: { id: editorial.id } });
    }
    expect(await db.notification.count({ where: { recipientId } })).toBe(0);

    await Promise.all(
      Array.from({ length: 3 }, () =>
        setReviewHelpfulVote(db, reporter, reviewLike),
      ),
    );
    await Promise.all(
      Array.from({ length: 3 }, () =>
        setCollectionLike(db, reporter, collectionLike),
      ),
    );
    const rows = await db.notification.findMany({
      where: { recipientId },
      orderBy: { type: "asc" },
      select: { actorId: true, type: true, reviewId: true, collectionId: true },
    });
    expect(rows).toEqual([
      {
        actorId,
        type: "REVIEW_LIKED",
        reviewId: review.id,
        collectionId: null,
      },
      {
        actorId,
        type: "COLLECTION_LIKED",
        reviewId: null,
        collectionId: collection.id,
      },
    ]);
    await setReviewHelpfulVote(db, reporter, { ...reviewLike, enabled: false });
    await setCollectionLike(db, reporter, {
      ...collectionLike,
      enabled: false,
    });
    expect(await db.notification.count({ where: { recipientId } })).toBe(2);
    await db.notification.deleteMany({ where: { recipientId } });
    await setUserBlock(db, author, { userId: actorId, enabled: true });
    await expect(
      setReviewHelpfulVote(db, reporter, reviewLike),
    ).rejects.toThrow("unavailable");
    await expect(
      setCollectionLike(db, reporter, collectionLike),
    ).rejects.toThrow("unavailable");
    await setUserBlock(db, author, { userId: actorId, enabled: false });
    await setReviewHelpfulVote(db, reporter, reviewLike);
    await setCollectionLike(db, reporter, collectionLike);
    expect(await db.notification.count({ where: { recipientId } })).toBe(0);
  });

  it("emits every supported moderation event and one event per final report resolution", async () => {
    const { author, reporter, moderator, review, collection } = await fixture();
    const targetId = author.user.id;
    await setUserBlock(db, author, { userId: moderator.userId, enabled: true });
    const warn = {
      type: "WARN" as const,
      targetId,
      reason,
      operationId: randomUUID(),
    };
    const [warning, retry] = await Promise.all([
      applyModerationAction(db, moderator, warn),
      applyModerationAction(db, moderator, warn),
    ]);
    expect(retry).toEqual(warning);
    expect(
      await db.adminAuditEvent.count({
        where: {
          actorId: moderator.userId,
          targetId,
          action: "moderation.action.warn",
        },
      }),
    ).toBe(1);
    const restriction = await applyModerationAction(db, moderator, {
      type: "RESTRICT",
      targetId,
      reason,
      expiresAt: future(),
    });
    const timed = await applyModerationAction(db, moderator, {
      type: "BAN",
      targetId,
      reason,
      expiresAt: future(),
    });
    const permanent = await applyModerationAction(db, moderator, {
      type: "BAN",
      targetId,
      reason,
    });
    await revokeModerationAction(db, moderator, restriction.id, reason);
    await revokeModerationAction(db, moderator, timed.id, reason);
    await revokeModerationAction(db, moderator, permanent.id, reason);
    await expect(
      revokeModerationAction(db, moderator, permanent.id, reason),
    ).rejects.toThrow("no longer active");

    await submitReport(db, reporter, {
      targetType: "REVIEW",
      targetId: review.id,
      reason: "SPAM",
    });
    await submitReport(db, reporter, {
      targetType: "COLLECTION",
      targetId: collection.id,
      reason: "SPAM",
    });
    const resolved = await db.report.findFirstOrThrow({
      where: { reporterId: reporter.user.id, targetId: review.id },
    });
    const dismissed = await db.report.findFirstOrThrow({
      where: { reporterId: reporter.user.id, targetId: collection.id },
    });
    await updateModerationReport(db, moderator, resolved.id, {
      action: "transition",
      status: "IN_REVIEW",
      reason,
    });
    expect(
      await db.notification.count({ where: { recipientId: reporter.user.id } }),
    ).toBe(0);
    const hide = {
      type: "HIDE_REVIEW" as const,
      targetId: review.id,
      reportId: resolved.id,
      resolveReport: true,
      reason,
      operationId: randomUUID(),
    };
    const hiddenReview = await applyModerationAction(db, moderator, hide);
    expect(await applyModerationAction(db, moderator, hide)).toEqual(
      hiddenReview,
    );
    const hiddenCollection = await applyModerationAction(db, moderator, {
      type: "HIDE_COLLECTION",
      targetId: collection.id,
      reason,
    });
    await revokeModerationAction(db, moderator, hiddenReview.id, reason);
    await revokeModerationAction(db, moderator, hiddenCollection.id, reason);
    await updateModerationReport(db, moderator, dismissed.id, {
      action: "transition",
      status: "DISMISSED",
      reason,
    });
    await expect(
      updateModerationReport(db, moderator, dismissed.id, {
        action: "transition",
        status: "DISMISSED",
        reason,
      }),
    ).rejects.toThrow("already closed");
    const moderation = await db.notification.findMany({
      where: { recipientId: targetId },
      select: { type: true, moderationActionId: true, actorId: true },
    });
    expect(
      moderation
        .map(({ type, moderationActionId, actorId }) => {
          expect(actorId).toBeNull();
          return `${type}:${moderationActionId}`;
        })
        .sort(),
    ).toEqual(
      [
        `ACCOUNT_WARNING:${warning.id}`,
        `ACCOUNT_RESTRICTED:${restriction.id}`,
        `ACCOUNT_BANNED:${timed.id}`,
        `ACCOUNT_BANNED:${permanent.id}`,
        ...[restriction, timed, permanent].map(
          ({ id }) => `ENFORCEMENT_REVOKED:${id}`,
        ),
        ...[hiddenReview, hiddenCollection].flatMap(({ id }) => [
          `CONTENT_HIDDEN:${id}`,
          `CONTENT_RESTORED:${id}`,
        ]),
      ].sort(),
    );
    const reports = await db.notification.findMany({
      where: { recipientId: reporter.user.id, type: "REPORT_RESOLVED" },
      select: { reportId: true, actorId: true },
    });
    expect(reports.every(({ actorId }) => actorId === null)).toBe(true);
    expect(reports.map(({ reportId }) => reportId).sort()).toEqual(
      [resolved.id, dismissed.id].sort(),
    );
  });

  it("rolls back the business mutation and audit when the notification write fails", async () => {
    const { author, reporter, moderator, review } = await fixture();
    const failure = vi
      .spyOn(notificationDelivery, "createNotification")
      .mockRejectedValue(new Error("Notification write failed."));
    try {
      await expect(
        setReviewHelpfulVote(db, reporter, {
          reviewId: review.id,
          enabled: true,
        }),
      ).rejects.toThrow("Notification write failed.");
      await expect(
        applyModerationAction(db, moderator, {
          type: "HIDE_REVIEW",
          targetId: review.id,
          reason,
        }),
      ).rejects.toThrow("Notification write failed.");
    } finally {
      failure.mockRestore();
    }
    expect(
      await db.reviewHelpfulVote.count({ where: { reviewId: review.id } }),
    ).toBe(0);
    expect(
      await db.moderationAction.count({ where: { targetId: review.id } }),
    ).toBe(0);
    expect(
      await db.adminAuditEvent.count({
        where: { actorId: moderator.userId, targetId: review.id },
      }),
    ).toBe(0);
    expect(
      await db.notification.count({ where: { recipientId: author.user.id } }),
    ).toBe(0);
    expect(
      (await db.review.findUniqueOrThrow({ where: { id: review.id } }))
        .moderationHiddenAt,
    ).toBeNull();
  });

  it("shows only the viewer's user-facing history, including expired, revoked and removed content actions", async () => {
    const { author, reporter, moderator, title, review, collection } =
      await fixture();
    const targetId = author.user.id;
    expect(await readMyAccountHealth(db, author)).toMatchObject({
      standing: "good",
      history: [],
    });
    await expect(readMyAccountHealth(db, null)).rejects.toMatchObject({
      name: "AuthenticationRequiredError",
    });
    const warning = await applyModerationAction(db, moderator, {
      type: "WARN",
      targetId,
      reason: "Private reporter reference.",
      internalNote: "Sensitive review material.",
      userFacingReason: "Please mark spoilers.",
    });
    expect(await readMyAccountHealth(db, author)).toMatchObject({
      standing: "warning",
      active: [],
      history: [
        {
          id: warning.id,
          status: "RECORDED",
          userFacingReason: "Please mark spoilers.",
        },
      ],
    });
    const restriction = {
      type: "RESTRICT" as const,
      targetId,
      reason,
      expiresAt: future(),
    };
    const expired = await applyModerationAction(db, moderator, restriction);
    const revoked = await applyModerationAction(db, moderator, restriction);
    const active = await applyModerationAction(db, moderator, restriction);
    expect((await readMyAccountHealth(db, author)).active).toHaveLength(3);
    await db.moderationAction.update({
      where: { id: expired.id },
      data: {
        createdAt: new Date(Date.now() - 120_000),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await revokeModerationAction(db, moderator, revoked.id, reason);

    await expect(
      setTitleRating(db, author, { titleId: title.id, category: "HOOKED" }),
    ).rejects.toThrow("restricted from making this change");
    const hidden = await applyModerationAction(db, moderator, {
      type: "HIDE_REVIEW",
      targetId: review.id,
      reason,
    });
    await applyModerationAction(db, moderator, {
      type: "HIDE_COLLECTION",
      targetId: collection.id,
      reason,
    });
    await db.review.delete({ where: { id: review.id } });
    const health = await readMyAccountHealth(db, author);
    expect(health).toMatchObject({
      standing: "restricted",
      active: [{ id: active.id, status: "ACTIVE" }],
    });
    expect(health.history.find(({ id }) => id === expired.id)?.status).toBe(
      "EXPIRED",
    );
    expect(health.history.find(({ id }) => id === revoked.id)?.status).toBe(
      "REVOKED",
    );
    expect(health.history.find(({ id }) => id === hidden.id)).toMatchObject({
      type: "HIDE_REVIEW",
      userFacingReason: null,
    });
    expect(health.history.some(({ type }) => type === "HIDE_COLLECTION")).toBe(
      true,
    );
    expect(Object.keys(health.history[0] ?? {}).sort()).toEqual([
      "createdAt",
      "expiresAt",
      "id",
      "revokedAt",
      "status",
      "type",
      "userFacingReason",
    ]);
    expect(await readMyAccountHealth(db, reporter)).toMatchObject({
      history: [],
      active: [],
      standing: "good",
    });
    await revokeModerationAction(db, moderator, active.id, reason);
    expect(await readMyAccountHealth(db, author)).toMatchObject({
      standing: "warning",
      active: [],
    });
  });

  it("allows one-time read-only suspension access by verified email and distinguishes temporary and permanent bans", async () => {
    const { author, reporter, moderator } = await fixture();
    const targetId = author.user.id;
    const ip = "127.0.0.1";
    expect(await issueSuspensionCode(db, reporter.user.email, ip)).toBeNull();
    const expiresAt = future();
    const temporary = await applyModerationAction(db, moderator, {
      type: "BAN",
      targetId,
      reason,
      expiresAt,
      userFacingReason: "Repeated disruptive activity.",
    });
    await expect(readMyAccountHealth(db, author)).rejects.toMatchObject({
      name: "AccountUnavailableError",
    });
    const sessions = await db.session.count({ where: { userId: targetId } });
    const proof = await issueSuspensionCode(db, author.user.email, ip);
    if (!proof) throw new Error("Expected a suspension code");
    expect(await verifyEmailToken(proof.code)).toBe("invalid");
    const results = await Promise.all([
      readSuspensionWithCode(db, proof.code, ip),
      readSuspensionWithCode(db, proof.code, ip),
    ]);
    expect(results.filter(Boolean)).toMatchObject([
      {
        standing: "temporary",
        active: [
          {
            id: temporary.id,
            expiresAt,
            userFacingReason: "Repeated disruptive activity.",
          },
        ],
      },
    ]);
    expect(await db.session.count({ where: { userId: targetId } })).toBe(
      sessions,
    );

    const permanent = await applyModerationAction(db, moderator, {
      type: "BAN",
      targetId,
      reason,
    });
    const permanentProof = await issueSuspensionCode(db, author.user.email, ip);
    if (!permanentProof) throw new Error("Expected a suspension code");
    const suspension = await readSuspensionWithCode(
      db,
      permanentProof.code,
      ip,
    );
    expect(suspension?.standing).toBe("permanent");
    expect(suspension?.active.map(({ id }) => id).sort()).toEqual(
      [permanent.id, temporary.id].sort(),
    );
    const expiredProof = await issueSuspensionCode(db, author.user.email, ip);
    const finalProof = await issueSuspensionCode(db, author.user.email, ip);
    if (!expiredProof || !finalProof)
      throw new Error("Expected suspension codes");
    await db.verificationToken.update({
      where: { token: expiredProof.tokenHash },
      data: { expires: new Date(0) },
    });
    expect(await readSuspensionWithCode(db, expiredProof.code, ip)).toBeNull();
    await revokeModerationAction(db, moderator, permanent.id, reason);
    await revokeModerationAction(db, moderator, temporary.id, reason);
    expect(await readSuspensionWithCode(db, finalProof.code, ip)).toEqual({
      standing: "ended",
      active: [],
    });
  });

  it("allows eligible users to manage only their own blocks, including during restrictions", async () => {
    const { author, reporter, moderator } = await fixture();
    const third = await member();
    const block = { userId: author.user.id, enabled: true };

    await expect(setUserBlock(db, null, block)).rejects.toMatchObject({
      name: "AuthenticationRequiredError",
    });
    await expect(
      setUserBlock(
        db,
        { ...reporter, user: { ...reporter.user, emailVerified: null } },
        block,
      ),
    ).rejects.toMatchObject({ name: "EmailVerificationRequiredError" });
    await expect(
      setUserBlock(db, reporter, { ...block, userId: reporter.user.id }),
    ).rejects.toThrow("You cannot block yourself");
    await applyModerationAction(db, moderator, {
      type: "RESTRICT",
      targetId: reporter.user.id,
      reason,
      expiresAt: future(),
    });

    await Promise.all(
      Array.from({ length: 4 }, () => setUserBlock(db, reporter, block)),
    );
    await setUserBlock(db, reporter, { ...block, userId: third.user.id });
    const firstPage = await listBlockedUsers(db, reporter, { pageSize: 1 });
    const secondPage = await listBlockedUsers(db, reporter, {
      page: 2,
      pageSize: 1,
    });
    expect(firstPage.total).toBe(2);
    expect(
      [...firstPage.items, ...secondPage.items]
        .map(({ userId }) => userId)
        .sort(),
    ).toEqual([author.user.id, third.user.id].sort());
    expect(await hasBlockedUser(db, reporter, author.user.id)).toBe(true);
    expect(await hasBlockedUser(db, author, reporter.user.id)).toBe(false);
    expect(
      await hasBlockingRelationship(db, author.user.id, reporter.user.id),
    ).toBe(true);
    await setUserBlock(db, author, {
      userId: reporter.user.id,
      enabled: false,
    });
    expect(
      await hasBlockingRelationship(db, reporter.user.id, author.user.id),
    ).toBe(true);

    await setUserBlock(db, author, { userId: reporter.user.id, enabled: true });
    await Promise.all(
      Array.from({ length: 3 }, () =>
        setUserBlock(db, reporter, { ...block, enabled: false }),
      ),
    );
    expect(
      await hasBlockingRelationship(db, author.user.id, reporter.user.id),
    ).toBe(true);
    await setUserBlock(db, author, {
      userId: reporter.user.id,
      enabled: false,
    });
    expect(
      await hasBlockingRelationship(db, author.user.id, reporter.user.id),
    ).toBe(false);
    await applyModerationAction(db, moderator, {
      type: "BAN",
      targetId: reporter.user.id,
      reason,
    });
    await expect(setUserBlock(db, reporter, block)).rejects.toMatchObject({
      name: "AccountUnavailableError",
    });
  });

  it("enforces blocking on public queries and interactions without discarding existing engagement or safety access", async () => {
    const { author, reporter, moderator, title, review, collection, marker } =
      await fixture();
    await setTitleRating(db, author, { titleId: title.id, category: "HOOKED" });
    expect(
      await db.libraryEntry.findUnique({
        where: {
          userId_titleId: { userId: author.user.id, titleId: title.id },
        },
      }),
    ).toMatchObject({ status: "PLAYING" });
    await setReviewHelpfulVote(db, reporter, {
      reviewId: review.id,
      enabled: true,
    });
    await setCollectionBookmark(db, reporter, {
      collectionId: collection.id,
      enabled: true,
    });
    await setCollectionLike(db, reporter, {
      collectionId: collection.id,
      enabled: true,
    });
    const pulse = await getAudiencePulse(db, title.id);
    const block = { userId: reporter.user.id, enabled: true };
    await setUserBlock(db, author, block);

    for (const [viewer, target] of [
      [reporter, author],
      [author, reporter],
    ] as const) {
      expect(
        await getPublicProfileByUsername(
          target.user.username,
          undefined,
          viewer.user.id,
        ),
      ).toBeNull();
      expect(await getProfileActivity(db, target.user.id, viewer)).toBeNull();
      expect(
        await searchPublicProfiles(
          db,
          { query: target.user.username },
          viewer.user.id,
        ),
      ).toEqual([]);
    }
    expect(await getTitleReviews(db, title.id, reporter)).toMatchObject({
      total: 0,
      items: [],
    });
    expect(await getReviewHelpfulState(db, review.id, reporter)).toBeNull();
    await expect(
      revealTitleReview(db, title.id, review.id, reporter),
    ).rejects.toThrow("unavailable");
    await expect(
      setReviewHelpfulVote(db, reporter, {
        reviewId: review.id,
        enabled: false,
      }),
    ).rejects.toThrow("unavailable");
    expect(
      await getCollectionCard(db, { slug: collection.slug }, reporter),
    ).toBeNull();
    expect(
      await listCollectionItems(db, { id: collection.id }, reporter),
    ).toBeNull();
    expect(await readCollectionCover(db, collection.id, reporter)).toBeNull();
    expect(
      await searchPublicCollections(db, { query: marker }, reporter),
    ).toEqual([]);
    expect(
      await listPublicCollections(db, { query: marker }, reporter),
    ).toMatchObject({ items: [], total: 0 });
    expect(
      await listBookmarkedCollections(db, reporter, { query: marker }),
    ).toMatchObject({ items: [], total: 0 });
    await expect(
      setCollectionLike(db, reporter, {
        collectionId: collection.id,
        enabled: false,
      }),
    ).rejects.toThrow("unavailable");
    await expect(
      setCollectionBookmark(db, reporter, {
        collectionId: collection.id,
        enabled: false,
      }),
    ).rejects.toThrow("unavailable");

    await submitReport(db, reporter, {
      targetType: "REVIEW",
      targetId: review.id,
      reason: "SPAM",
    });
    await submitReport(db, reporter, {
      targetType: "COLLECTION",
      targetId: collection.id,
      reason: "SPAM",
    });
    const filed = await db.report.findFirstOrThrow({
      where: { reporterId: reporter.user.id, targetId: review.id },
    });
    expect(await getModerationReport(db, moderator, filed.id)).toMatchObject({
      targetId: review.id,
    });
    expect(await getAudiencePulse(db, title.id)).toEqual(pulse);
    expect(
      await db.libraryEntry.count({
        where: { titleId: title.id, userId: author.user.id },
      }),
    ).toBe(1);
    expect(await getTitleReviews(db, title.id)).toMatchObject({ total: 1 });
    expect(await getCollectionCard(db, { id: collection.id })).toBeTruthy();

    await setUserBlock(db, author, { ...block, enabled: false });
    expect(
      await searchPublicProfiles(
        db,
        { query: author.user.username },
        reporter.user.id,
      ),
    ).toMatchObject([{ userId: author.user.id }]);
    expect(await getReviewHelpfulState(db, review.id, reporter)).toEqual({
      viewerHasVoted: true,
      helpfulCount: 1,
    });
    expect(
      await listBookmarkedCollections(db, reporter, { query: marker }),
    ).toMatchObject({ items: [{ id: collection.id, liked: true }], total: 1 });
  });

  it("filters reports, preserves confidential context, and audits notes and status transitions", async () => {
    const { reporter, author, moderator, review } = await fixture();
    const second = await member();
    const reportInput = {
      targetType: "REVIEW",
      targetId: review.id,
      reason: "SPAM",
    } as const;
    await submitReport(db, reporter, reportInput);
    await submitReport(db, second, reportInput);
    const report = await db.report.findFirstOrThrow({
      where: { reporterId: reporter.user.id, reviewId: review.id },
    });
    const noPermission = await staff("CONTENT_EDITOR");
    await expect(
      getModerationReport(db, noPermission.context, report.id),
    ).rejects.toMatchObject({ name: "PermissionRequiredError" });
    await expect(
      updateModerationReport(db, noPermission.context, report.id, {
        action: "note",
        text: reason,
      }),
    ).rejects.toMatchObject({ name: "PermissionRequiredError" });
    const linked = await listRelatedModerationReports(
      db,
      moderator,
      report.id,
      { pageSize: 1 },
    );
    expect(linked).toMatchObject({
      total: 1,
      items: [{ reporterId: second.user.id }],
    });
    expect(
      await listModerationReports(db, moderator, {
        targetType: "REVIEW",
        status: "PENDING",
        reason: "SPAM",
        createdFrom: new Date(report.createdAt.getTime() - 60_000),
        createdBefore: future(),
        pageSize: 1,
      }),
    ).toMatchObject({
      page: 1,
      pageSize: 1,
      items: [{ targetType: "REVIEW", status: "PENDING" }],
    });

    await updateModerationReport(db, moderator, report.id, {
      action: "transition",
      status: "IN_REVIEW",
      reason,
    });
    await updateModerationReport(db, moderator, report.id, {
      action: "note",
      text: "Needing follow-up.",
    });
    await updateModerationReport(db, moderator, report.id, {
      action: "note",
      text: "Second internal note.",
    });
    const warning = await applyModerationAction(db, moderator, {
      type: "WARN",
      targetId: author.user.id,
      reportId: report.id,
      reason,
    });
    await updateModerationReport(db, moderator, report.id, {
      action: "transition",
      status: "RESOLVED",
      reason,
    });
    await expect(
      updateModerationReport(db, moderator, report.id, {
        action: "transition",
        status: "DISMISSED",
        reason,
      }),
    ).rejects.toThrow("already closed");
    expect(await getModerationReport(db, moderator, report.id)).toMatchObject({
      status: "RESOLVED",
      resolvedById: moderator.userId,
      resolutionNote: reason,
      reporter: { id: reporter.user.id },
      notes: [
        { text: "Second internal note." },
        { text: "Needing follow-up." },
      ],
      actions: [{ id: warning.id, type: "WARN" }],
    });
    const audit = await db.adminAuditEvent.findMany({
      where: { targetId: report.id, actorId: moderator.userId },
    });
    expect(audit).toHaveLength(4);
    expect(JSON.stringify(audit)).not.toContain("Needing follow-up");
    expect(await readEffectiveAccountStatus(db, author.user.id)).toBe("ACTIVE");
    expect(
      await listModerationActions(db, moderator, { targetId: author.user.id }),
    ).toMatchObject([{ id: warning.id }]);
  });

  it("searches and pages a report queue and resolves a report atomically with enforcement", async () => {
    const { author, reporter, moderator, collection, marker } = await fixture();
    const nextReporter = await member();
    const input = {
      targetType: "COLLECTION",
      targetId: collection.id,
      reason: "SPAM",
    } as const;
    await submitReport(db, reporter, input);
    await submitReport(db, nextReporter, input);
    const queue = {
      query: marker,
      sort: "oldest",
      pageSize: 1,
      status: "PENDING",
    } as const;
    const first = await listModerationReports(db, moderator, queue);
    const second = await listModerationReports(db, moderator, {
      ...queue,
      page: 2,
    });
    expect(first).toMatchObject({
      total: 2,
      items: [{ relatedCount: 1, reporterId: reporter.user.id }],
    });
    const target = second.items[0]!;
    expect(target).toMatchObject({
      relatedCount: 1,
      reporterId: nextReporter.user.id,
    });
    const enforcement = {
      type: "HIDE_COLLECTION",
      targetId: collection.id,
      reportId: target.id,
      resolveReport: true,
      reason,
    } as const;
    await expect(
      applyModerationAction(db, moderator, {
        ...enforcement,
        type: "RESTRICT",
        targetId: author.user.id,
        expiresAt: new Date(0),
      }),
    ).rejects.toThrow("expiration must be in the future");
    expect(await getModerationReport(db, moderator, target.id)).toMatchObject({
      status: "PENDING",
      actions: [],
    });
    expect(
      await db.notification.count({ where: { reportId: target.id } }),
    ).toBe(0);
    const action = await applyModerationAction(db, moderator, enforcement);
    expect(await getModerationReport(db, moderator, target.id)).toMatchObject({
      status: "RESOLVED",
      actions: [{ id: action.id }],
    });
    expect(
      await db.notification.count({
        where: { reportId: target.id, recipientId: nextReporter.user.id },
      }),
    ).toBe(1);
    expect(
      await listEnforcementHistory(db, moderator, {
        targetId: collection.id,
        target: "collection",
        state: "ACTIVE",
        actor: moderator.userId,
      }),
    ).toMatchObject({ total: 1, items: [{ id: action.id }] });
    await expect(
      applyModerationAction(db, moderator, enforcement),
    ).rejects.toThrow("already closed");
    expect(await listModerationReports(db, moderator, queue)).toMatchObject({
      total: 1,
    });
    expect(
      await db.adminAuditEvent.count({
        where: {
          actorId: moderator.userId,
          targetId: { in: [collection.id, target.id] },
        },
      }),
    ).toBe(2);
  });

  it("hides reviews and collections across reads and interactions and preserves original lifecycle on restore", async () => {
    const { author, reporter, moderator, title, review, collection, marker } =
      await fixture();
    await setReviewHelpfulVote(db, reporter, {
      reviewId: review.id,
      enabled: true,
    });
    await setCollectionBookmark(db, reporter, {
      collectionId: collection.id,
      enabled: true,
    });
    const hideReview = () =>
      applyModerationAction(db, moderator, {
        type: "HIDE_REVIEW",
        targetId: review.id,
        reason,
      });
    const hidden = await Promise.allSettled([hideReview(), hideReview()]);
    const winner = hidden.find((item) => item.status === "fulfilled");
    expect(hidden.filter((item) => item.status === "fulfilled")).toHaveLength(
      1,
    );
    if (!winner) throw new Error("Expected one moderation action.");
    await updateCollection(db, author, {
      id: collection.id,
      visibility: "UNLISTED",
    });
    const hiddenCollection = await applyModerationAction(db, moderator, {
      type: "HIDE_COLLECTION",
      targetId: collection.id,
      reason,
    });
    expect(await getTitleReviews(db, title.id)).toMatchObject({
      total: 0,
      items: [],
    });
    expect(await getViewerTitleReview(db, author, title.id)).toBeNull();
    expect(
      await getProfileActivity(db, author.user.id, null, { tab: "reviews" }),
    ).toMatchObject({ data: { stats: { reviews: 0 }, items: [] } });
    await expect(revealTitleReview(db, title.id, review.id)).rejects.toThrow(
      "review is unavailable",
    );
    await expect(
      setReviewHelpfulVote(db, reporter, {
        reviewId: review.id,
        enabled: false,
      }),
    ).rejects.toThrow("review is unavailable");
    expect(await searchPublicCollections(db, { query: marker })).toEqual([]);
    expect(
      await getCollectionCard(db, { id: collection.id }, author),
    ).toBeNull();
    const storage = {
      readObject: vi.fn(),
      uploadObject: vi.fn(),
      deleteObject: vi.fn(),
    };
    await db.collection.update({
      where: { id: collection.id },
      data: {
        coverObjectKey: `private/collections/${collection.id}/cover/${randomUUID()}.webp`,
      },
    });
    expect(
      await readCollectionCover(db, collection.id, null, storage),
    ).toBeNull();
    expect(storage.readObject).not.toHaveBeenCalled();
    await expect(
      setCollectionLike(db, reporter, {
        collectionId: collection.id,
        enabled: true,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      updateCollection(db, author, { id: collection.id, visibility: "PUBLIC" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await deleteCollection(db, author, collection.id);
    await revokeModerationAction(db, moderator, hiddenCollection.id, reason);
    await revokeModerationAction(db, moderator, winner.value.id, reason);
    expect(
      await getCollectionCard(db, { id: collection.id }, author),
    ).toBeNull();
    expect(
      await db.collection.findUnique({ where: { id: collection.id } }),
    ).toMatchObject({
      moderationHiddenAt: null,
      visibility: "UNLISTED",
    });
    expect(
      (await db.collection.findUniqueOrThrow({ where: { id: collection.id } }))
        .deletedAt,
    ).toBeInstanceOf(Date);
    expect(await getTitleReviews(db, title.id)).toMatchObject({
      items: [{ id: review.id, helpfulCount: 1 }],
    });
    expect(
      (await db.review.findUniqueOrThrow({ where: { id: review.id } }))
        .updatedAt,
    ).toEqual(review.updatedAt);
    expect(
      await db.adminAuditEvent.count({
        where: {
          actorId: moderator.userId,
          targetId: { in: [review.id, collection.id] },
        },
      }),
    ).toBe(4);
  });

  it("rolls back a content hide and its history when the audit write fails", async () => {
    const { moderator, title, review } = await fixture();
    const failure = vi
      .spyOn(audit, "appendAuditEvent")
      .mockRejectedValueOnce(new Error("Audit write failed."));
    try {
      await expect(
        applyModerationAction(db, moderator, {
          type: "HIDE_REVIEW",
          targetId: review.id,
          reason,
        }),
      ).rejects.toThrow("Audit write failed.");
    } finally {
      failure.mockRestore();
    }
    expect(
      await db.moderationAction.count({ where: { targetId: review.id } }),
    ).toBe(0);
    expect(await getTitleReviews(db, title.id)).toMatchObject({
      items: [{ id: review.id }],
    });
  });

  it("enforces overlapping restrictions and bans, revocation, and expiration without changing baseline status", async () => {
    const { author, reporter, moderator, title, review, collection } =
      await fixture();
    const targetId = reporter.user.id;
    const restrict = {
      type: "RESTRICT" as const,
      targetId,
      expiresAt: future(),
    };
    await expect(async () =>
      applyModerationAction(db, moderator, { ...restrict, reason: " no " }),
    ).rejects.toMatchObject({ name: "ZodError" });
    const restriction = await applyModerationAction(db, moderator, {
      ...restrict,
      reason: "Bot",
    });
    await expect(
      setTitleRating(db, reporter, { titleId: title.id, category: "HOOKED" }),
    ).rejects.toMatchObject({ name: "AccountUnavailableError" });
    await expect(
      createTitleReview(db, reporter, {
        titleId: title.id,
        text: "Restricted",
        spoiler: false,
      }),
    ).rejects.toMatchObject({ name: "AccountUnavailableError" });
    await expect(
      createCollection(db, reporter, { name: "Restricted" }),
    ).rejects.toMatchObject({ name: "AccountUnavailableError" });
    await expect(
      setCollectionBookmark(db, reporter, {
        collectionId: collection.id,
        enabled: true,
      }),
    ).rejects.toMatchObject({ name: "AccountUnavailableError" });
    await expect(
      setReviewHelpfulVote(db, reporter, {
        reviewId: review.id,
        enabled: true,
      }),
    ).rejects.toMatchObject({ name: "AccountUnavailableError" });
    expect(await readEffectiveAccountStatus(db, targetId)).toBe("RESTRICTED");
    const permanent = await applyModerationAction(db, moderator, {
      type: "BAN",
      targetId,
      reason,
    });
    const temporary = await applyModerationAction(db, moderator, {
      type: "BAN",
      targetId,
      expiresAt: future(),
      reason,
    });
    expect(await readEffectiveAccountStatus(db, targetId)).toBe("BANNED");
    expect(
      await searchPublicProfiles(db, { query: reporter.user.username }),
    ).toEqual([]);
    expect(
      await getProfileActivity(db, targetId, null, { tab: "reviews" }),
    ).toBeNull();
    await revokeModerationAction(db, moderator, permanent.id, reason);
    expect(await readEffectiveAccountStatus(db, targetId)).toBe("BANNED");
    const past = {
      createdAt: new Date(Date.now() - 120_000),
      expiresAt: new Date(Date.now() - 60_000),
    };
    await db.moderationAction.update({
      where: { id: temporary.id },
      data: past,
    });
    expect(await readEffectiveAccountStatus(db, targetId)).toBe("RESTRICTED");
    await db.moderationAction.update({
      where: { id: restriction.id },
      data: past,
    });
    expect(await readEffectiveAccountStatus(db, targetId)).toBe("ACTIVE");
    await expect(
      setReviewHelpfulVote(db, reporter, {
        reviewId: review.id,
        enabled: true,
      }),
    ).resolves.toMatchObject({ viewerHasVoted: true });
    expect(
      await db.user.findUnique({
        where: { id: targetId },
        select: { status: true },
      }),
    ).toEqual({ status: "ACTIVE" });
    expect(
      await db.review.findUnique({
        where: { id: review.id },
        select: { userId: true },
      }),
    ).toEqual({ userId: author.user.id });
    expect(
      await db.moderationAction.findUnique({ where: { id: permanent.id } }),
    ).toMatchObject({ revokedById: moderator.userId, revokeReason: reason });
  });

  it("protects privileged staff, checks live roles, and blocks an existing staff session while a ban is active", async () => {
    const owner = await staff("OWNER");
    const admin = await staff("ADMIN");
    const target = await staff("MODERATOR");
    const { user } = await member();
    await expect(
      applyModerationAction(db, admin.context, {
        type: "BAN",
        targetId: owner.context.userId,
        reason,
      }),
    ).rejects.toThrow("cannot moderate");
    const ban = await applyModerationAction(db, admin.context, {
      type: "BAN",
      targetId: target.context.userId,
      reason,
    });
    expect(await getStaffAccessBySessionToken(target.token)).toEqual({
      status: "forbidden",
      reason: "account",
    });
    await expect(
      applyModerationAction(db, target.context, {
        type: "WARN",
        targetId: user.id,
        reason,
      }),
    ).rejects.toThrow("unavailable");
    await revokeModerationAction(db, admin.context, ban.id, reason);
    expect(await getStaffAccessBySessionToken(target.token)).toMatchObject({
      status: "authorized",
    });
    await db.staffRoleAssignment.deleteMany({
      where: { userId: target.context.userId },
    });
    await expect(
      applyModerationAction(db, target.context, {
        type: "WARN",
        targetId: user.id,
        reason,
      }),
    ).rejects.toMatchObject({ name: "StaffRequiredError" });
  });
});
