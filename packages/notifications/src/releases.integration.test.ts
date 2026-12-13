import { randomUUID } from "node:crypto";
import * as delivery from "@townhawll/db/notification-delivery";
import type { Prisma } from "@townhawll/db/runtime-client";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  clearNotifications,
  listNotifications,
  updateNotificationPreferences,
} from "./index.ts";
import { processTitleReleaseNotifications } from "./jobs.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Use a disposable local PostgreSQL test database.");
}
const releaseDay = new Date("2038-04-10T00:00:00Z");
const previously = new Date("2038-03-01T00:00:00Z");
let db: typeof import("@townhawll/db").db;
const userIds: string[] = [];
const titleIds: string[] = [];

async function member(input: Omit<Prisma.UserCreateInput, "email"> = {}) {
  const user = await db.user.create({
    data: {
      email: `release-${randomUUID()}@example.test`,
      emailVerified: previously,
      ...input,
    },
    select: { id: true, status: true, emailVerified: true },
  });
  userIds.push(user.id);
  return {
    user: { ...user, username: null },
    expires: "2099-01-01T00:00:00.000Z",
  };
}

async function title(input: Partial<Prisma.TitleCreateInput> = {}) {
  const type = input.type ?? "GAME";
  const row = await db.title.create({
    data: {
      slug: `release-${randomUUID()}`,
      title: "Release fixture",
      type,
      publicationStatus: "PUBLISHED",
      reviewStatus: "APPROVED",
      primaryReleaseDate: releaseDay,
      createdAt: previously,
      ...(type === "GAME"
        ? { game: { create: {} } }
        : type === "MOVIE"
          ? { movie: { create: {} } }
          : { series: { create: {} } }),
      ...input,
    },
    select: { id: true, slug: true, title: true },
  });
  titleIds.push(row.id);
  return row;
}

function track(
  userId: string,
  titleId: string,
  input: Partial<Prisma.LibraryEntryCreateManyInput> = {},
) {
  return db.libraryEntry.create({
    data: {
      userId,
      titleId,
      status: "WANT_TO_PLAY",
      createdAt: previously,
      statusSince: previously,
      ...input,
    },
  });
}

function deliveries() {
  return db.notification.findMany({
    where: {
      recipientId: { in: userIds },
      titleId: { in: titleIds },
      type: "TITLE_RELEASED",
    },
    select: { id: true, titleId: true, recipientId: true, actorId: true },
  });
}

describe.skipIf(!enabled)("release notifications PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
  });
  afterEach(async () => {
    await db.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
    await db.title.deleteMany({ where: { id: { in: titleIds.splice(0) } } });
  });
  afterAll(async () => db?.$disconnect());

  it("delivers exact-date games, movies, shows and anime through small title and recipient batches", async () => {
    const [first, second, game, movie, show, anime] = await Promise.all([
      member(),
      member({ status: "RESTRICTED" }),
      title(),
      title({ type: "MOVIE" }),
      title({ type: "SERIES" }),
      title({ type: "SERIES", isAnime: true }),
    ]);
    const id = first.user.id;
    await track(id, game.id);
    await track(second.user.id, game.id);
    for (const row of [movie, show, anime])
      await track(id, row.id, { status: "INTERESTED_IN" });
    await processTitleReleaseNotifications(db, {
      now: releaseDay,
      titleBatchSize: 1,
      recipientBatchSize: 1,
    });
    const rows = await deliveries();
    expect(rows.map(({ titleId }) => titleId).sort()).toEqual(
      [game.id, game.id, movie.id, show.id, anime.id].sort(),
    );
    expect(rows.every(({ actorId }) => actorId === null)).toBe(true);
    expect(
      rows.filter(({ recipientId }) => recipientId === second.user.id),
    ).toHaveLength(1);
    const inbox = await listNotifications(db, first);
    for (const [row, kind, route, verb] of [
      [game, "GAME", "games", "been released"],
      [movie, "MOVIE", "movies", "been released"],
      [show, "SERIES", "series", "premiered"],
      [anime, "ANIME", "series", "premiered"],
    ] as const) {
      const href = `/${route}/${row.slug}`;
      expect(inbox.items.find((item) => item.href === href)).toMatchObject({
        title: {
          id: row.id,
          slug: row.slug,
          name: row.title,
          contentType: kind,
          releaseDate: "2038-04-10",
          posterUrl: null,
        },
        message: `${row.title} has ${verb}.`,
      });
    }
    expect(
      await db.libraryEntry.findUnique({
        where: { userId_titleId: { userId: id, titleId: movie.id } },
      }),
    ).toMatchObject({ status: "INTERESTED_IN" });
  });

  it("skips ineligible titles, late or removed tracking, and unavailable recipients", async () => {
    const [
      viewer,
      banned,
      unverified,
      eligible,
      postponed,
      unknown,
      approximate,
      draft,
      imported,
      old,
      early,
      delayed,
      cancelled,
    ] = await Promise.all([
      member(),
      member({ status: "BANNED" }),
      member({ emailVerified: null }),
      title(),
      title(),
      title({ primaryReleaseDate: null }),
      title({
        primaryReleaseDate: null,
        partialReleaseDate: { precision: "MONTH", year: 2038, month: 4 },
      }),
      title({ publicationStatus: "DRAFT" }),
      title({ createdAt: releaseDay }),
      title({ primaryReleaseDate: new Date("2038-04-03") }),
      title({ game: { create: { releaseStatus: "EARLY_ACCESS" } } }),
      title({ game: { create: { releaseStatus: "DELAYED" } } }),
      title({ type: "MOVIE", movie: { create: { status: "CANCELED" } } }),
    ]);
    for (const row of [
      postponed,
      unknown,
      approximate,
      draft,
      imported,
      old,
      early,
      delayed,
    ])
      await track(viewer.user.id, row.id);
    await db.title.update({
      where: { id: postponed.id },
      data: { primaryReleaseDate: new Date("2038-04-11") },
    });
    await track(viewer.user.id, cancelled.id, { status: "INTERESTED_IN" });
    await track(viewer.user.id, eligible.id, {
      status: "WANT_TO_PLAY",
      statusSince: releaseDay,
    });
    await track(banned.user.id, eligible.id);
    await track(unverified.user.id, eligible.id);
    const removed = await member();
    const removedEntry = await track(removed.user.id, eligible.id);
    await db.libraryEntry.delete({
      where: {
        userId_titleId: { userId: removedEntry.userId, titleId: eligible.id },
      },
    });
    const wrongStatus = await member();
    await track(wrongStatus.user.id, eligible.id, { status: "PLAYING" });
    await processTitleReleaseNotifications(db, { now: releaseDay });
    expect(await deliveries()).toEqual([]);
    await processTitleReleaseNotifications(db, {
      now: new Date("2038-04-11T10:00:00Z"),
    });
    expect((await deliveries()).map(({ titleId }) => titleId)).toEqual([
      postponed.id,
    ]);
  });

  it("catches up after missed runs and prevents duplicate delivery after clearing or a date correction", async () => {
    const [viewer, game] = await Promise.all([
      member(),
      title({ primaryReleaseDate: new Date("2038-04-04") }),
    ]);
    await track(viewer.user.id, game.id);
    await Promise.all([
      processTitleReleaseNotifications(db, { now: releaseDay }),
      processTitleReleaseNotifications(db, { now: releaseDay }),
    ]);
    expect(await deliveries()).toHaveLength(1);
    expect(await clearNotifications(db, viewer)).toEqual({ count: 1 });
    await db.title.update({
      where: { id: game.id },
      data: { primaryReleaseDate: releaseDay },
    });
    await processTitleReleaseNotifications(db, { now: releaseDay });
    expect(await deliveries()).toEqual([]);
    expect(
      await db.notificationDelivery.count({
        where: { recipientId: viewer.user.id },
      }),
    ).toBe(1);
  });

  it("honors release opt-outs and never backfills a release that occurred before opting back in", async () => {
    const [disabled, resumed, game, nextGame] = await Promise.all([
      member(),
      member(),
      title(),
      title({ primaryReleaseDate: new Date("2038-04-11") }),
    ]);
    for (const viewer of [disabled, resumed]) {
      await updateNotificationPreferences(
        db,
        viewer,
        { notifyTitleReleases: false },
        previously,
      );
      await track(viewer.user.id, game.id);
      await track(viewer.user.id, nextGame.id);
    }
    const resumeTime = new Date("2038-04-10T12:00:00Z");
    await updateNotificationPreferences(
      db,
      resumed,
      { notifyTitleReleases: true },
      resumeTime,
    );
    await processTitleReleaseNotifications(db, { now: resumeTime });
    expect(
      await db.notificationDelivery.count({
        where: { recipientId: { in: [disabled.user.id, resumed.user.id] } },
      }),
    ).toBe(2);
    expect(await deliveries()).toEqual([]);
    await updateNotificationPreferences(
      db,
      disabled,
      { notifyTitleReleases: true },
      resumeTime,
    );
    await processTitleReleaseNotifications(db, {
      now: new Date("2038-04-11T09:00:00Z"),
    });
    const rows = await deliveries();
    expect(rows.map(({ titleId }) => titleId)).toEqual([
      nextGame.id,
      nextGame.id,
    ]);
    expect(rows.map(({ recipientId }) => recipientId).sort()).toEqual(
      [disabled.user.id, resumed.user.id].sort(),
    );
  });

  it("retries a failed recipient batch without replaying a batch that already committed", async () => {
    const [first, second, game] = await Promise.all([
      member(),
      member(),
      title(),
    ]);
    await track(first.user.id, game.id);
    await track(second.user.id, game.id);
    const write = delivery.createNotifications;
    const failure = vi
      .spyOn(delivery, "createNotifications")
      .mockImplementationOnce(write)
      .mockRejectedValueOnce(new Error("Release writer temporarily failed."));
    try {
      await expect(
        processTitleReleaseNotifications(db, {
          now: releaseDay,
          recipientBatchSize: 1,
        }),
      ).rejects.toThrow("temporarily failed");
    } finally {
      failure.mockRestore();
    }
    expect(await deliveries()).toHaveLength(1);
    await processTitleReleaseNotifications(db, {
      now: releaseDay,
      recipientBatchSize: 1,
    });
    expect(
      (await deliveries()).map(({ recipientId }) => recipientId).sort(),
    ).toEqual([first.user.id, second.user.id].sort());
  });
});
