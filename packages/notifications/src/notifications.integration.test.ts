import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  clearNotifications,
  countUnreadNotifications,
  createNotification,
  createNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationsRead,
  removeExpiredNotifications,
} from "./index.ts";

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
const users: string[] = [];
const titles: string[] = [];

async function member() {
  const username = `notify_${randomUUID().slice(0, 8)}`;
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
    },
    select: { id: true, emailVerified: true, status: true },
  });
  users.push(user.id);
  return { user: { ...user, username }, expires: "2099-01-01T00:00:00Z" };
}

async function title() {
  const row = await db.title.create({
    data: {
      slug: `notification-${randomUUID()}`,
      title: "Notification fixture",
      type: "GAME",
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
      game: { create: {} },
    },
  });
  titles.push(row.id);
  return row;
}

const follower = (recipientId: string, actorId: string) =>
  ({ type: "NEW_FOLLOWER", recipientId, actorId }) as const;
const release = (recipientId: string, titleId: string) =>
  ({ type: "TITLE_RELEASED", recipientId, titleId }) as const;

describe.skipIf(!enabled)("notifications PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
  });
  afterEach(async () => {
    const ids = users.splice(0);
    await db.report.deleteMany({ where: { reporterId: { in: ids } } });
    await db.moderationAction.deleteMany({
      where: { targetUserId: { in: ids } },
    });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.title.deleteMany({ where: { id: { in: titles.splice(0) } } });
  });
  afterAll(async () => db?.$disconnect());

  it("validates payloads and creates actor and system batches idempotently under concurrency", async () => {
    const [recipient, actor, game, secondGame] = await Promise.all([
      member(),
      member(),
      title(),
      title(),
    ]);
    const recipientId = recipient.user.id;
    const social = follower(recipientId, actor.user.id);
    const system = release(recipientId, game.id);
    const withExternalHref = { ...system, href: "https://example.test" };
    expect(() => createNotifications(db, [social, withExternalHref])).toThrow();
    await expect(
      createNotification(db, follower(recipientId, recipientId)),
    ).rejects.toMatchObject({ name: "ZodError" });
    expect(await countUnreadNotifications(db, recipient)).toBe(0);
    const otherRelease = release(recipientId, secondGame.id);
    const results = await Promise.all([
      createNotifications(db, [social, system, social, otherRelease]),
      createNotifications(db, [otherRelease, system, social]),
      createNotifications(db, [system, social]),
    ]);
    expect(results.flatMap(({ created }) => created)).toHaveLength(3);
    expect(await createNotification(db, system)).toBeNull();
    const { items } = await listNotifications(db, recipient);
    expect(items.find(({ type }) => type === "NEW_FOLLOWER")).toMatchObject({
      actor: {
        username: actor.user.username,
        displayName: actor.user.username,
        avatarUrl: null,
      },
      href: `/u/${actor.user.username}`,
    });
    expect(
      items.find(({ href }) => href === `/games/${game.slug}`),
    ).toMatchObject({
      type: "TITLE_RELEASED",
      title: { id: game.id, name: game.title, posterUrl: null },
    });
    expect(
      await db.notificationDelivery.count({ where: { recipientId } }),
    ).toBe(3);
  });

  it("paginates ties with a stable cursor and scopes reads, read updates and clears to the recipient", async () => {
    const [recipient, outsider, game] = await Promise.all([
      member(),
      member(),
      title(),
    ]);
    const recipientId = recipient.user.id;
    const now = new Date("2026-12-13T12:00:00Z");
    const tied = new Date(now.getTime() - 1_000);
    const ids = [
      `${recipientId}_a`,
      `${recipientId}_b`,
      `${recipientId}_c`,
    ] as const;
    await db.notification.createMany({
      data: ids.map((id, index) => ({
        id,
        recipientId,
        titleId: game.id,
        type: "TITLE_RELEASED",
        createdAt: index === 0 ? new Date(tied.getTime() - 1) : tied,
      })),
    });
    const first = await listNotifications(db, recipient, { limit: 1 }, now);
    expect(first.items.map(({ id }) => id)).toEqual([ids[2]]);
    if (!first.nextCursor) throw new Error("Expected a cursor");
    await db.notification.delete({ where: { id: first.nextCursor.id } });
    const second = await listNotifications(
      db,
      recipient,
      { cursor: first.nextCursor, limit: 2 },
      now,
    );
    expect(second.items.map(({ id }) => id)).toEqual([ids[1], ids[0]]);
    expect(second.nextCursor).toBeNull();
    await expect(listNotifications(db, null, {}, now)).rejects.toMatchObject({
      name: "AuthenticationRequiredError",
    });
    expect(await listNotifications(db, outsider, {}, now)).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(await markNotificationsRead(db, outsider, ids, now)).toEqual({
      count: 0,
    });
    expect(await clearNotifications(db, outsider)).toEqual({ count: 0 });
    expect(await markNotificationsRead(db, recipient, [ids[0]], now)).toEqual({
      count: 1,
    });
    expect(await markNotificationsRead(db, recipient, [ids[0]], now)).toEqual({
      count: 0,
    });
    expect(await countUnreadNotifications(db, recipient, now)).toBe(1);
    expect(await markAllNotificationsRead(db, recipient, now)).toEqual({
      count: 1,
    });
    expect(await countUnreadNotifications(db, recipient, now)).toBe(0);
    expect(
      (await listNotifications(db, recipient, {}, now)).items.every(
        ({ readAt }) => readAt === now.toISOString(),
      ),
    ).toBe(true);
    await db.user.update({
      where: { id: recipientId },
      data: { status: "BANNED" },
    });
    expect(await countUnreadNotifications(db, recipient, now)).toBe(0);
    expect((await listNotifications(db, recipient, {}, now)).items).toEqual([]);
    expect(await clearNotifications(db, recipient)).toEqual({ count: 0 });
    await db.user.update({
      where: { id: recipientId },
      data: { status: "ACTIVE" },
    });
    expect(await clearNotifications(db, recipient)).toEqual({ count: 2 });
  });

  it("excludes inaccessible references and blocked actors from pages and unread counts", async () => {
    const [recipient, actor, game, secondGame] = await Promise.all([
      member(),
      member(),
      title(),
      title(),
    ]);
    const recipientId = recipient.user.id;
    const actorId = actor.user.id;
    const review = await db.review.create({
      data: {
        titleId: game.id,
        userId: recipientId,
        text: "Private review body for fixture",
      },
    });
    const collection = await db.collection.create({
      data: {
        ownerId: recipientId,
        name: "Fixture collection",
        slug: randomUUID(),
        visibility: "PUBLIC",
      },
    });
    await createNotifications(db, [
      follower(recipientId, actorId),
      { type: "REVIEW_LIKED", recipientId, actorId, reviewId: review.id },
      {
        type: "COLLECTION_LIKED",
        recipientId,
        actorId,
        collectionId: collection.id,
      },
      release(recipientId, game.id),
      release(recipientId, secondGame.id),
    ]);
    expect(await countUnreadNotifications(db, recipient)).toBe(5);
    expect(
      (await listNotifications(db, recipient)).items.find(
        ({ type }) => type === "REVIEW_LIKED",
      ),
    ).toMatchObject({ reviewId: review.id, title: { id: game.id } });
    await db.review.update({
      where: { id: review.id },
      data: { moderationHiddenAt: new Date() },
    });
    await db.collection.update({
      where: { id: collection.id },
      data: { deletedAt: new Date() },
    });
    await db.title.update({
      where: { id: game.id },
      data: { publicationStatus: "DRAFT" },
    });
    expect(await countUnreadNotifications(db, recipient)).toBe(2);
    await db.userBlock.create({
      data: { blockerId: actorId, blockedId: recipientId },
    });
    expect(
      await createNotification(db, follower(actorId, recipientId)),
    ).toBeNull();
    expect(
      await createNotification(db, follower(recipientId, actorId)),
    ).toBeNull();
    expect(await markAllNotificationsRead(db, recipient)).toEqual({ count: 1 });
    expect(
      (await listNotifications(db, recipient)).items.map(({ type }) => type),
    ).toEqual(["TITLE_RELEASED"]);
    await db.title.delete({ where: { id: secondGame.id } });
    await db.user.delete({ where: { id: actorId } });
    expect((await listNotifications(db, recipient)).items).toEqual([]);
    expect(await db.notification.count({ where: { recipientId } })).toBe(5);
  });

  it("discloses only recipient-safe moderation data and preserves receipts after clearing", async () => {
    const [recipient, staff] = await Promise.all([member(), member()]);
    const recipientId = recipient.user.id;
    const warn = await db.moderationAction.create({
      data: {
        type: "WARN",
        actorId: staff.user.id,
        targetId: recipientId,
        targetUserId: recipientId,
        reason: "internal reason marker",
        internalNote: "private note marker",
        userFacingReason: "Please mark spoilers.",
      },
    });
    const report = await db.report.create({
      data: {
        reporterId: recipientId,
        targetType: "PROFILE",
        targetId: staff.user.id,
        targetUserId: staff.user.id,
        status: "RESOLVED",
        reason: "SPAM",
        explanation: "confidential report text",
        resolvedById: staff.user.id,
        resolvedAt: new Date(),
        resolutionNote: "private resolution note",
      },
    });
    await db.userBlock.create({
      data: { blockerId: recipientId, blockedId: staff.user.id },
    });
    const events = [
      { type: "ACCOUNT_WARNING", recipientId, moderationActionId: warn.id },
      { type: "REPORT_RESOLVED", recipientId, reportId: report.id },
    ] as const;
    expect((await createNotifications(db, events)).created).toHaveLength(2);
    await createNotification(db, { ...events[0], recipientId: staff.user.id });
    await createNotification(db, { ...events[1], recipientId: staff.user.id });
    expect((await listNotifications(db, staff)).items).toEqual([]);
    const list = await listNotifications(db, recipient);
    expect(
      list.items.find(({ type }) => type === "ACCOUNT_WARNING"),
    ).toMatchObject({
      href: "/settings/account-health",
      moderation: { userFacingReason: "Please mark spoilers." },
    });
    expect(
      list.items.find(({ type }) => type === "REPORT_RESOLVED"),
    ).toMatchObject({
      href: null,
      message: "Your submitted report has been reviewed.",
    });
    const serialized = JSON.stringify(list);
    for (const forbidden of [
      staff.user.id,
      staff.user.username,
      "internal reason marker",
      "private note marker",
      "confidential report text",
      "private resolution note",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(await clearNotifications(db, recipient)).toEqual({ count: 2 });
    expect((await createNotifications(db, events)).created).toEqual([]);
    expect(await db.moderationAction.count({ where: { id: warn.id } })).toBe(1);
    expect(await db.report.count({ where: { id: report.id } })).toBe(1);
  });

  it("uses an inclusive 30-day boundary and removes expired rows in batches without reopening release delivery", async () => {
    const [recipient, game, otherGame] = await Promise.all([
      member(),
      title(),
      title(),
    ]);
    const recipientId = recipient.user.id;
    const now = new Date("1901-02-01T00:00:00Z");
    const atBoundary = new Date("1901-01-02T00:00:00Z");
    const delivery = release(recipientId, game.id);
    const expired = await createNotification(db, delivery);
    const current = await createNotification(
      db,
      release(recipientId, otherGame.id),
    );
    if (!expired || !current) throw new Error("Expected notification rows");
    await db.notification.update({
      where: { id: expired.id },
      data: { createdAt: new Date(atBoundary.getTime() - 1) },
    });
    await db.notification.update({
      where: { id: current.id },
      data: { createdAt: atBoundary },
    });
    expect(
      (await listNotifications(db, recipient, {}, now)).items.map(
        ({ id }) => id,
      ),
    ).toEqual([current.id]);
    expect(await countUnreadNotifications(db, recipient, now)).toBe(1);
    await removeExpiredNotifications(db, 1, now);
    expect(
      await db.notification.findUnique({ where: { id: expired.id } }),
    ).toBeNull();
    expect(
      await db.notification.findUnique({ where: { id: current.id } }),
    ).not.toBeNull();
    expect(await createNotification(db, delivery)).toBeNull();
  });

  it("rolls back delivery claims and notifications with a caller transaction", async () => {
    const [recipient, game] = await Promise.all([member(), title()]);
    const recipientId = recipient.user.id;
    const input = release(recipientId, game.id);
    await expect(
      db.$transaction(async (tx) => {
        expect(await createNotification(tx, input)).not.toBeNull();
        throw new Error("rollback business operation");
      }),
    ).rejects.toThrow("rollback business operation");
    expect(
      await db.notificationDelivery.count({ where: { recipientId } }),
    ).toBe(0);
    expect(await db.notification.count({ where: { recipientId } })).toBe(0);
    expect(await createNotification(db, input)).not.toBeNull();
  });
});
