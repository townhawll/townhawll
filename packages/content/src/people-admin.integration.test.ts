import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PermissionRequiredError } from "@townhawll/auth/permissions";
import * as catalogueLibrary from "./catalogue-library.ts";
import type { PersonCandidate } from "@townhawll/integrations/catalogue-candidates";
import type { MediaCandidate } from "@townhawll/integrations/contracts";
import {
  catalogueArtworkProviders,
  cataloguePeopleProvider,
} from "./discovery-providers.ts";
import { staffFixture } from "./fixtures.ts";
import {
  createPerson,
  discoverPeople,
  listPeople,
  mutatePerson,
  readPerson,
} from "./people-admin.ts";
import {
  peopleDiscoveryQuery,
  peopleListQuery,
  personDetailQuery,
} from "./people-contracts.ts";
import { findPublicPersonDetail } from "./public-catalogue.ts";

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
const requestId = () => randomUUID();
const providerId = () => String(randomInt(1_000_000, 2_000_000_000));
const portraitUrl = "https://image.tmdb.org/t/p/original/person-fixture.jpg";
const missing = { state: "missing", reason: "NOT_PROVIDED" } as const;
const detail = personDetailQuery.parse({});

async function actor() {
  const marker = randomUUID();
  const user = await db.user.create({
    data: { email: `people-${marker}@example.test` },
  });
  return {
    marker,
    admin: staffFixture(user.id, ["ADMIN"]),
    editor: staffFixture(user.id, ["CONTENT_EDITOR"]),
    reader: staffFixture(user.id, ["MODERATOR"]),
  };
}

function candidate(id: string): PersonCandidate {
  const identity = { provider: "TMDB", entity: "person", id } as const;
  const provenance = {
    identity,
    fetchedAt: "2026-01-01T00:00:00.000Z",
    sourceUpdatedAt: null,
    sourceUrl: null,
  };
  return {
    identity,
    name: "Provider Actor",
    provenance,
    aliases: ["Screen Name", "screen name"],
    originalName: missing,
    biography: missing,
    birthday: missing,
    deathday: missing,
    placeOfBirth: missing,
    media: missing,
    detailStatus: "AVAILABLE",
  };
}

describe.skipIf(!enabled)("dedicated catalogue people", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("paginates deterministic name and alias matches and filters by archive state", async () => {
    const { marker, editor, reader, admin } = await actor();
    const b = await createPerson(
      db,
      editor,
      {
        action: "create",
        person: {
          name: `B ${marker}`,
          aliases: [`Stage ${marker}`, `stage ${marker}`],
        },
      },
      requestId(),
    );
    const a = await createPerson(
      db,
      editor,
      {
        action: "create",
        person: { name: `A ${marker}`, aliases: [`Stage ${marker}`] },
      },
      requestId(),
    );
    const q = `sTaGe ${marker.slice(0, 12)}`;
    const first = await listPeople(
      db,
      reader,
      peopleListQuery.parse({ q, pageSize: 1 }),
    );
    expect(first.total).toBe(2);
    expect(first.items.map(({ id }) => id)).toEqual([a.id]);
    const second = await listPeople(
      db,
      reader,
      peopleListQuery.parse({ q, pageSize: 1, page: 2 }),
    );
    expect(second.items.map(({ id }) => id)).toEqual([b.id]);
    expect(second.items[0]?.aliases).toEqual([`Stage ${marker}`]);
    expect(
      (
        await listPeople(
          db,
          reader,
          peopleListQuery.parse({ q: `B ${marker}` }),
        )
      ).items[0]?.id,
    ).toBe(b.id);
    await mutatePerson(
      db,
      admin,
      b.id,
      {
        action: "archive",
        revision: b.revision,
        reason: "Duplicate directory entry pending review",
        confirmed: true,
      },
      requestId(),
    );
    expect(
      (await listPeople(db, reader, peopleListQuery.parse({ q }))).total,
    ).toBe(1);
    expect(
      (
        await listPeople(
          db,
          reader,
          peopleListQuery.parse({ q, status: "archived" }),
        )
      ).items[0]?.id,
    ).toBe(b.id);
  });

  it("requires override permission and a fresh revision for metadata and retains existing credits after archival", async () => {
    const { marker, admin, editor, reader } = await actor();
    const created = await createPerson(
      db,
      admin,
      { action: "create", person: { name: marker, birthday: "1980-01-01" } },
      requestId(),
    );
    const changes = {
      action: "update" as const,
      revision: created.revision,
      changes: {
        name: "Updated Person",
        biography: "Reviewed biography.",
        aliases: ["Updated Alias"],
      },
    };
    await expect(
      mutatePerson(db, editor, created.id, changes, requestId()),
    ).rejects.toThrow(PermissionRequiredError);
    await expect(
      mutatePerson(
        db,
        admin,
        created.id,
        {
          action: "update",
          revision: created.revision,
          changes: { deathday: "1970-01-01" },
        },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const edited = await mutatePerson(
      db,
      admin,
      created.id,
      changes,
      requestId(),
    );
    expect(edited).toHaveProperty("revision");
    await expect(
      mutatePerson(
        db,
        admin,
        created.id,
        {
          action: "update",
          revision: created.revision,
          changes: { biography: null },
        },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const title = await db.title.create({
      data: {
        title: "Published title",
        slug: marker,
        type: "MOVIE",
        movie: { create: {} },
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
      },
    });
    const credit = await db.credit.create({
      data: {
        personId: created.id,
        titleId: title.id,
        type: "CAST",
        characterName: "Lead",
      },
    });
    const beforeArchive = await readPerson(db, reader, created.id, detail);
    expect(beforeArchive).toMatchObject({
      biography: "Reviewed biography.",
      birthday: "1980-01-01",
      credits: {
        total: 1,
        items: [{ id: credit.id, title: { id: title.id } }],
      },
    });
    const saved = await mutatePerson(
      db,
      admin,
      created.id,
      {
        action: "archive",
        revision: beforeArchive.revision,
        confirmed: true,
        reason: "Retire directory listing",
      },
      requestId(),
    );
    expect(saved).toHaveProperty("revision");
    const archived = await readPerson(db, reader, created.id, detail);
    expect(archived.archivedAt).not.toBeNull();
    await expect(
      findPublicPersonDetail(db, created.id, 1),
    ).resolves.toMatchObject({ id: created.id, name: "Updated Person" });
    await expect(
      mutatePerson(
        db,
        admin,
        created.id,
        {
          action: "delete",
          revision: archived.revision,
          confirmed: true,
          reason: "Discard incomplete entry",
        },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "DEPENDENCIES" });
    expect(await db.credit.count({ where: { id: credit.id } })).toBe(1);
    await mutatePerson(
      db,
      admin,
      created.id,
      {
        action: "restore",
        revision: archived.revision,
        confirmed: true,
        reason: "Restore directory listing",
      },
      requestId(),
    );
    expect(
      (await readPerson(db, reader, created.id, detail)).archivedAt,
    ).toBeNull();
  });

  it("permanently deletes only an archived, unreferenced person and records the reason", async () => {
    const { admin, editor } = await actor();
    const created = await createPerson(
      db,
      editor,
      {
        action: "create",
        person: { name: "Orphan", aliases: ["Former name"] },
      },
      requestId(),
    );
    const archive = {
      action: "archive",
      revision: created.revision,
      confirmed: true,
      reason: "Remove unused record",
    } as const;
    await expect(
      mutatePerson(db, editor, created.id, archive, requestId()),
    ).rejects.toThrow(PermissionRequiredError);
    await expect(
      mutatePerson(
        db,
        admin,
        created.id,
        { ...archive, action: "delete" },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await mutatePerson(db, admin, created.id, archive, requestId());
    const archived = await readPerson(db, admin, created.id, detail);
    expect(archived.canDeletePermanently).toBe(true);
    const id = requestId();
    await expect(
      mutatePerson(
        db,
        admin,
        created.id,
        { ...archive, action: "delete", revision: archived.revision },
        id,
      ),
    ).resolves.toEqual({ id: created.id, deleted: true });
    await expect(
      readPerson(db, admin, created.id, detail),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(
      await db.personAlias.count({ where: { personId: created.id } }),
    ).toBe(0);
    await expect(
      db.adminAuditEvent.findFirst({ where: { requestId: id } }),
    ).resolves.toMatchObject({
      action: "catalogue.person.deleted",
      reason: archive.reason,
    });
  });

  it("imports one provider identity through concurrent requests, keeps aliases and lists existing matches", async () => {
    const { admin, reader } = await actor();
    const id = providerId(),
      person = candidate(id);
    const load = vi
      .spyOn(cataloguePeopleProvider, "read")
      .mockResolvedValue(person);
    const search = vi
      .spyOn(cataloguePeopleProvider, "search")
      .mockResolvedValue({ people: [person], nextPage: 2 });
    const input = {
      action: "import",
      provider: "TMDB",
      providerPersonId: id,
    } as const;
    try {
      await expect(
        createPerson(db, reader, input, requestId()),
      ).rejects.toThrow(PermissionRequiredError);
      expect(load).not.toHaveBeenCalled();
      const settled = await Promise.allSettled([
        createPerson(db, admin, input, requestId()),
        createPerson(db, admin, input, requestId()),
      ]);
      const success = settled.find((result) => result.status === "fulfilled");
      if (!success) throw new Error("Expected a successful import.");
      const canonical = success.value;
      expect(
        settled.find((result) => result.status === "rejected"),
      ).toMatchObject({
        reason: { code: "PROVIDER_IDENTITY_CONFLICT", personId: canonical.id },
      });
      expect(await readPerson(db, admin, canonical.id, detail)).toMatchObject({
        aliases: ["Screen Name"],
        creditCount: 0,
        mappings: [{ provider: "TMDB", providerPersonId: id }],
      });
      await expect(
        discoverPeople(
          db,
          admin,
          peopleDiscoveryQuery.parse({ q: "Provider Actor" }),
        ),
      ).resolves.toMatchObject({
        items: [{ personId: canonical.id, providerPersonId: id }],
        nextPage: 2,
      });
      await mutatePerson(
        db,
        admin,
        canonical.id,
        {
          action: "archive",
          revision: canonical.revision,
          confirmed: true,
          reason: "Archive provider profile",
        },
        requestId(),
      );
      const archived = await readPerson(db, admin, canonical.id, detail);
      await expect(
        mutatePerson(
          db,
          admin,
          canonical.id,
          {
            action: "delete",
            revision: archived.revision,
            confirmed: true,
            reason: "Delete provider profile",
          },
          requestId(),
        ),
      ).rejects.toMatchObject({ code: "DEPENDENCIES" });
      const mapping = await db.personProviderMapping.findUnique({
        where: {
          provider_providerPersonId: { provider: "TMDB", providerPersonId: id },
        },
      });
      expect(mapping?.personId).toBe(canonical.id);
    } finally {
      load.mockRestore();
      search.mockRestore();
    }
  });

  it("shows the active OPTIMIZED portrait in the directory", async () => {
    const { admin, marker } = await actor();
    const person = await createPerson(
      db,
      admin,
      { action: "create", person: { name: `Portrait ${marker}` } },
      requestId(),
    );
    const asset = await db.mediaAsset.create({
      data: {
        personId: person.id,
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
      },
    });
    const key = "people/optimized-fixture.webp";
    const optimizedUrl =
      "https://media.example.test/people/optimized-fixture.webp";
    const version = await db.mediaAssetVersion.create({
      data: {
        mediaAssetId: asset.id,
        processingProfile: "portrait",
        processingVersion: "v1",
        status: "READY",
        activatedAt: new Date(),
        variants: {
          create: {
            type: "OPTIMIZED",
            objectKey: key,
            width: 320,
            height: 480,
            mimeType: "image/webp",
            byteSize: 100,
          },
        },
      },
    });
    await db.mediaAsset.update({
      where: { id: asset.id },
      data: { currentVersionId: version.id },
    });
    const publicUrl = vi
      .spyOn(catalogueLibrary, "catalogueArtworkUrl")
      .mockImplementation((objectKey) => (objectKey ? optimizedUrl : null));
    try {
      const result = await listPeople(
        db,
        admin,
        peopleListQuery.parse({ q: marker, portrait: "present" }),
      );
      expect(result.items).toMatchObject([
        { id: person.id, portraitUrl: optimizedUrl },
      ]);
      expect(publicUrl).toHaveBeenCalledWith(key);
    } finally {
      publicUrl.mockRestore();
    }
  });

  it("queues a first portrait for an unmapped person and protects the resulting asset from person deletion", async () => {
    const { admin } = await actor();
    const person = await createPerson(
      db,
      admin,
      { action: "create", person: { name: "Manual portrait" } },
      requestId(),
    );
    const slot = {
      action: "manualPortrait",
      assetId: null,
      revision: null,
      selectionId: null,
      url: portraitUrl,
    } as const;
    await expect(
      mutatePerson(
        db,
        admin,
        person.id,
        { ...slot, url: "https://images.example.test/portrait.jpg" },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const schedule = vi.fn();
    await expect(
      mutatePerson(db, admin, person.id, slot, requestId(), schedule),
    ).resolves.toMatchObject({ state: "QUEUED", currentVersionId: null });
    expect(schedule).toHaveBeenCalledTimes(1);
    const archived = {
      action: "archive",
      revision: person.revision,
      reason: "Retire person while retaining media",
      confirmed: true,
    } as const;
    await mutatePerson(db, admin, person.id, archived, requestId());
    const details = await readPerson(db, admin, person.id, detail);
    expect(details.canDeletePermanently).toBe(false);
    await expect(
      mutatePerson(
        db,
        admin,
        person.id,
        { ...archived, action: "delete", revision: details.revision },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "DEPENDENCIES" });
  });

  it("queues and retries a mapped portrait independently of title credits, preserving the active version", async () => {
    const { admin, editor } = await actor();
    const person = candidate(providerId());
    const portrait: MediaCandidate = {
      owner: { kind: "PERSON", identity: person.identity },
      purpose: "PERSON_IMAGE",
      sourceType: "PROFILE",
      providerAssetId: "/person-fixture.jpg",
      sourceUrl: portraitUrl,
      width: 800,
      height: 1200,
      languageCode: null,
      provenance: person.provenance,
    };
    const load = vi
      .spyOn(cataloguePeopleProvider, "read")
      .mockResolvedValue(person);
    const images = vi
      .spyOn(catalogueArtworkProviders, "tmdb")
      .mockResolvedValue({ images: [portrait], partial: false });
    const schedule = vi.fn();
    try {
      const { id } = await createPerson(
        db,
        admin,
        {
          action: "import",
          provider: "TMDB",
          providerPersonId: person.identity.id,
        },
        requestId(),
      );
      const slot = {
        assetId: null,
        revision: null,
        selectionId: null,
      } as const;
      await expect(
        mutatePerson(
          db,
          editor,
          id,
          { action: "manualPortrait", ...slot, url: portraitUrl },
          requestId(),
        ),
      ).rejects.toThrow(PermissionRequiredError);
      const existing = await db.mediaAsset.create({
        data: { personId: id, purpose: "PERSON_IMAGE", sourceType: "PROFILE" },
      });
      const active = await db.mediaAssetVersion.create({
        data: {
          mediaAssetId: existing.id,
          processingProfile: "portrait",
          processingVersion: "v1",
          status: "READY",
          providerSourceUrl: "https://image.tmdb.org/t/p/original/older.jpg",
          activatedAt: new Date(),
        },
      });
      await db.mediaAsset.update({
        where: { id: existing.id },
        data: { currentVersionId: active.id },
      });
      const alternatives = await mutatePerson(
        db,
        admin,
        id,
        { action: "discoverPortraits" },
        requestId(),
      );
      if (!alternatives || !("choices" in alternatives))
        throw new Error("Expected artwork alternatives.");
      expect(alternatives.choices[0]).toMatchObject({
        provider: "TMDB",
        language: null,
      });
      const replacement = {
        action: "selectPortrait",
        assetId: existing.id,
        revision: 0,
        selectionId: null,
        key: alternatives.choices[0]!.key,
      } as const;
      await expect(
        mutatePerson(db, admin, id, replacement, requestId(), schedule),
      ).resolves.toMatchObject({
        state: "QUEUED",
        currentVersionId: active.id,
      });
      await expect(
        mutatePerson(db, admin, id, replacement, requestId(), schedule),
      ).rejects.toMatchObject({ code: "MEDIA_SELECTION_CONFLICT" });
      const queued = await db.mediaAssetVersion.findFirstOrThrow({
        where: { mediaAssetId: existing.id, selectionRevision: { not: null } },
      });
      expect(queued.providerSourceUrl).toBe(portraitUrl);
      expect(queued.dispatchAfter).toBeInstanceOf(Date);
      await db.mediaAssetVersion.update({
        where: { id: queued.id },
        data: {
          status: "FAILED",
          dispatchAfter: null,
          failureRetryable: true,
          failureMessage: "UPLOAD_FAILED",
        },
      });
      await expect(
        mutatePerson(db, admin, id, { action: "portraitStatus" }, requestId()),
      ).resolves.toMatchObject({
        state: "FAILED",
        canRetry: true,
        currentVersionId: active.id,
      });
      await expect(
        mutatePerson(
          db,
          admin,
          id,
          { action: "retryPortrait", operationId: queued.id },
          requestId(),
          schedule,
        ),
      ).resolves.toMatchObject({
        state: "QUEUED",
        currentVersionId: active.id,
      });
      expect(schedule).toHaveBeenCalledTimes(2);
      expect((await readPerson(db, admin, id, detail)).creditCount).toBe(0);
    } finally {
      load.mockRestore();
      images.mockRestore();
    }
  });
});
