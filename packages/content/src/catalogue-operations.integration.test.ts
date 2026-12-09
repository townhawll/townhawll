import { describe, expect, it } from "vitest";
import { catalogueMediaEnabled } from "@townhawll/db/media-controls";
import {
  listCatalogueOperations,
  requestOperationalMediaRetry,
  setCatalogueMediaControl,
} from "./catalogue-operations.ts";
import { staffFixture } from "./fixtures.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = URL.parse(process.env.DATABASE_URL ?? "");
  if (
    !url ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error(
      "Operations integration tests require a local *_test database.",
    );
}

it("authorizes reads, retries and media controls independently", async () => {
  const editor = staffFixture("editor", ["CONTENT_EDITOR"]);
  const admin = staffFixture("admin", ["ADMIN"]);
  await expect(listCatalogueOperations(editor, {})).rejects.toThrow();
  await expect(
    requestOperationalMediaRetry(
      editor,
      crypto.randomUUID(),
      crypto.randomUUID(),
    ),
  ).rejects.toThrow();
  await expect(
    setCatalogueMediaControl(admin, {}, crypto.randomUUID()),
  ).rejects.toThrow();
});

describe.skipIf(!enabled)("catalogue operations in PostgreSQL", () => {
  it("scopes media retries to selected public catalogue jobs and audits one concurrent retry", async () => {
    const { db } = await import("@townhawll/db");
    const suffix = crypto.randomUUID();
    const actor = await db.user.create({
      data: { email: `ops-${suffix}@example.invalid` },
    });
    const staff = staffFixture(actor.id, ["TECHNICAL_ADMIN"]);
    const title = await db.title.create({
      data: { title: "Ops fixture", slug: `ops-${suffix}`, type: "MOVIE" },
    });
    const poster = await db.mediaAsset.create({
      data: { titleId: title.id, purpose: "POSTER", sourceType: "POSTER" },
    });
    const hero = await db.mediaAsset.create({
      data: { titleId: title.id, purpose: "HERO_ART", sourceType: "BACKDROP" },
    });
    const make = (mediaAssetId: string, failureRetryable: boolean) =>
      db.mediaAssetVersion.create({
        data: {
          id: crypto.randomUUID(),
          mediaAssetId,
          processingVersion: "v1",
          processingProfile: failureRetryable ? "poster" : "hero",
          providerSourceUrl: "https://image.tmdb.org/t/p/original/ops-test.jpg",
          selectionRevision: 0,
          status: "FAILED",
          failureStage: "download",
          failureMessage: "HTTP_FAILURE",
          failureRetryable,
        },
      });
    const [retryable, permanent] = await Promise.all([
      make(poster.id, true),
      make(hero.id, false),
    ]);
    const data = await listCatalogueOperations(staff, { status: "failed" });
    expect(data.jobs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: retryable.id,
          canRetry: true,
          failureCode: "HTTP_FAILURE",
        }),
        expect.objectContaining({ id: permanent.id, canRetry: false }),
      ]),
    );
    expect(data.jobs.find(({ id }) => id === retryable.id)).not.toHaveProperty(
      "providerSourceUrl",
    );
    await expect(
      requestOperationalMediaRetry(staff, permanent.id, crypto.randomUUID()),
    ).resolves.toBe("unavailable");
    const results = await Promise.all(
      Array.from({ length: 2 }, () =>
        requestOperationalMediaRetry(staff, retryable.id, crypto.randomUUID()),
      ),
    );
    expect(results.sort()).toEqual(["retried", "unavailable"]);
    expect(
      await db.adminAuditEvent.count({
        where: { targetId: retryable.id, action: "catalogue.media.retry" },
      }),
    ).toBe(1);
    const retried = await db.mediaAssetVersion.findUniqueOrThrow({
      where: { id: retryable.id },
    });
    expect(retried.dispatchAfter).toBeInstanceOf(Date);
    expect(retried.status).toBe("FAILED");
    const pending = await listCatalogueOperations(staff, { status: "pending" });
    expect(pending.jobs.some(({ id }) => id === retryable.id)).toBe(true);
    const failed = await listCatalogueOperations(staff, { status: "failed" });
    expect(failed.jobs.some(({ id }) => id === retryable.id)).toBe(false);
  });

  it("keeps environment disables authoritative and audits only the winning change", async () => {
    const { db } = await import("@townhawll/db");
    const actor = await db.user.create({
      data: { email: `switch-${crypto.randomUUID()}@example.invalid` },
    });
    const staff = staffFixture(actor.id, ["TECHNICAL_ADMIN"]);
    const requestId = crypto.randomUUID();
    const initial = await db.catalogueMediaControl.findUnique({
      where: { key: "PROCESSING" },
    });
    const pause = {
      key: "PROCESSING",
      paused: true,
      revision: initial?.revision ?? 0,
      reason: "Verify processing pause",
    };
    try {
      const results = await Promise.all([
        setCatalogueMediaControl(staff, pause, requestId),
        setCatalogueMediaControl(staff, pause, crypto.randomUUID()),
      ]);
      expect(results.sort()).toEqual(["conflict", "updated"]);
      await expect(catalogueMediaEnabled(db, "PROCESSING", {})).resolves.toBe(
        false,
      );
      expect(
        await db.adminAuditEvent.count({
          where: {
            actorId: actor.id,
            action: "system.catalogue_media.pause_changed",
          },
        }),
      ).toBe(1);
    } finally {
      const state = await db.catalogueMediaControl.findUnique({
        where: { key: "PROCESSING" },
      });
      if (state?.paused)
        await setCatalogueMediaControl(
          staff,
          { ...pause, paused: false, revision: state.revision },
          crypto.randomUUID(),
        );
    }
    await expect(catalogueMediaEnabled(db, "PROCESSING", {})).resolves.toBe(
      true,
    );
    await expect(
      catalogueMediaEnabled(db, "PROCESSING", {
        MEDIA_PROCESSING_ENABLED: "false",
      }),
    ).resolves.toBe(false);
  });
});
