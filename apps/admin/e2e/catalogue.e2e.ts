import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { getAuthSessionCookieName } from "@townhawll/auth/cookies";
import { createEditorialRepository } from "@townhawll/content/editorial-repository";
import { editorialField } from "@townhawll/content/editorial";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { getEffectivePermissions } from "@townhawll/auth/permissions";
import { catalogueObjectKey } from "../../../packages/storage/src/catalogue-key";
import { handoff } from "../../../packages/content/src/editorial/fixtures";

const admin = "http://127.0.0.1:3101";
const web = "http://127.0.0.1:3100";
let db: typeof import("../../../packages/db/src/client").db;

test.beforeAll(async () => {
  ({ db } = await import("../../../packages/db/src/client"));
});

async function signIn(
  context: BrowserContext,
  role: StaffContext["roles"][number],
) {
  const id = randomUUID();
  const email = `${id}@example.test`;
  const sessionToken = randomUUID();
  const user = await db.user.create({
    data: {
      id,
      email,
      name: `Fixture ${role}`,
      emailVerified: new Date(),
      staffRoleAssignments: { create: { role } },
      sessions: {
        create: { sessionToken, expires: new Date(Date.now() + 30 * 60_000) },
      },
    },
  });
  // Seed an Auth.js session so the real proxy and authorization queries run.
  // External OAuth sign-in is exercised separately from this catalogue suite.
  await context.addCookies([
    {
      name: getAuthSessionCookieName("development"),
      value: sessionToken,
      url: admin,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  return {
    userId: user.id,
    email,
    name: user.name,
    accountStatus: "ACTIVE",
    roles: [role],
    permissions: getEffectivePermissions([role]),
    username: null,
  } satisfies StaffContext;
}

test.beforeEach(async ({ context }) => {
  await context.route("**/*", (route) => {
    const origin = new URL(route.request().url()).origin;
    return origin === admin || origin === web
      ? route.continue()
      : route.abort();
  });
});
test.afterAll(() => db?.$disconnect());

for (const type of ["MOVIE", "SERIES", "GAME"] as const) {
  test(`${type} draft resumes, passes review and persists into the catalogue`, async ({
    context,
    page,
  }) => {
    const staff = await signIn(context, "CONTENT_EDITOR");
    const evidence = handoff(type, String(randomInt(1_000_000, 2_000_000_000)));
    const repository = createEditorialRepository(db);
    const { draft } = await repository.create(staff, evidence, randomUUID());
    await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 7,
        edits: {
          ...draft.document.edits,
          changes: {
            title: {
              isAnime: editorialField(
                false,
                evidence.candidate.title.mappings[0]!,
              ),
            },
          },
        },
      },
      randomUUID(),
    );

    await page.goto("/content/new");
    const draftLink = page.locator(`a[href="/content/drafts/${draft.id}"]`);
    await expect(draftLink).toBeVisible();
    await draftLink.click();
    await expect(
      page.getByRole("button", { name: "Check draft" }),
    ).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Check draft" }).click();
    const imported = page.getByText(
      "Saved to the catalogue as an unpublished draft.",
    );
    const submit = page.getByRole("button", { name: "Save to catalogue" });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(imported).toBeVisible();
    const row = await db.editorialImportDraft.findUniqueOrThrow({
      where: { id: draft.id },
      include: { importedTitle: { include: { providerMappings: true } } },
    });
    expect(row.importedTitle?.type).toBe(type);
    expect(row.importedTitle?.publicationStatus).toBe("DRAFT");
    expect(row.importedTitle?.providerMappings).toHaveLength(1);
    await page.getByRole("button", { name: "Back to Import Content" }).click();
    await expect(page).toHaveURL(/\/content\/new$/);
    await expect(
      page.getByRole("heading", { name: "Import Content" }),
    ).toBeVisible();
    await expect(draftLink).toHaveCount(0);

    if (type === "MOVIE") {
      await signIn(context, "OWNER");
      const title = row.importedTitle!;
      await page.goto(`/content/catalogue/${title.id}`);
      page.once("dialog", (dialog) => dialog.accept());
      await page
        .getByRole("button", { name: "Delete title", exact: true })
        .click();
      await expect(page).toHaveURL(/visibility=deleted/);
      await page.goto(`/content/drafts/${draft.id}`);
      await expect(page).toHaveURL(/visibility=deleted/);
      await expect(
        page.getByRole("row").filter({ hasText: title.title }),
      ).toContainText("Deleted");
      await expect(
        page.getByText("Saved to the catalogue as an unpublished draft."),
      ).toHaveCount(0);
    }
  });
}

test("catalogue filtering and pagination stay scoped to selected results", async ({
  context,
  page,
}) => {
  await signIn(context, "OWNER");
  const key = randomUUID();
  await db.title.createMany({
    data: [
      ...Array.from({ length: 25 }, (_, index) => ({
        title: `Page movie ${key} ${index}`,
        slug: `movie-${key}-${index}`,
        type: "MOVIE" as const,
      })),
      { title: `Excluded game ${key}`, slug: `game-${key}`, type: "GAME" },
    ],
  });
  await page.goto("/content/catalogue");
  await page.getByLabel("Search titles").fill(key);
  await page.getByRole("combobox", { name: "Type", exact: true }).click();
  await page.getByRole("option", { name: "Movies", exact: true }).click();
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("25 titles · Page 1 of 2")).toBeVisible();
  await expect(page.getByText(`Excluded game ${key}`)).toHaveCount(0);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByText("25 titles · Page 2 of 2")).toBeVisible();
  await expect(page.getByRole("link", { name: "Previous" })).toBeVisible();
});

test("catalogue mutations enforce permissions, stale revisions and publication blockers", async ({
  browser,
  context,
  page,
}) => {
  const owner = await signIn(context, "OWNER");
  const key = randomUUID();
  const title = await db.title.create({
    data: {
      title: `Publication fixture ${key}`,
      originalTitle: "Original fixture title",
      slug: `publication-${key}`,
      type: "MOVIE",
      overview: "A catalogue publication test.",
      isAnime: true,
      primaryReleaseDate: new Date("2001-08-09"),
      movie: { create: { runtimeMinutes: 95 } },
    },
  });
  const path = `/content/catalogue/${title.id}`;
  const endpoint = `/api/content/catalogue/${title.id}`;
  const publicUrl = `${web}/title/${title.slug}`;
  await page.goto(path);
  await expect(page.getByRole("heading", { name: title.title })).toBeVisible();
  await expect(page.getByLabel("Original title", { exact: true })).toHaveValue(
    "Original fixture title",
  );
  await expect(
    page.getByRole("checkbox", { name: "Anime", exact: true }),
  ).toBeChecked();
  const titleField = page.getByLabel("Title", { exact: true });
  const save = page.getByRole("button", { name: "Save changes" });
  await titleField.fill("Unsaved title");
  await expect(save).toBeEnabled();
  await titleField.fill(title.title);
  await expect(save).toBeDisabled();
  for (const blank of ["", "   "]) {
    await titleField.fill(blank);
    await expect(save).toBeDisabled();
    await page
      .getByRole("button", { name: "Classification", exact: true })
      .click();
    await page.getByRole("button", { name: "Check readiness" }).click();
    await expect(page.getByText("Enter a title before saving.")).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Publication requirements to complete" }),
    ).toContainText("Enter a title.");
    await expect(save).toBeDisabled();
  }
  await titleField.fill("Restored title");
  await expect(save).toBeEnabled();
  await titleField.fill(title.title);
  await page.getByRole("button", { name: "Releases", exact: true }).click();
  await expect(page.getByLabel("Runtime in minutes")).toHaveValue("95");
  await expect(
    page.getByLabel("Average episode runtime in minutes"),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Game release details" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  expect((await page.request.get(publicUrl)).status()).toBe(404);

  const readerContext = await browser.newContext({ baseURL: admin });
  try {
    const reader = await readerContext.newPage();
    await reader.goto(path);
    await expect(reader).toHaveURL(/\/login/);
    await signIn(readerContext, "MODERATOR");
    await reader.goto(path);
    await expect(
      reader.getByRole("heading", { name: title.title }),
    ).toBeVisible();
    await expect(
      reader.getByRole("button", { name: "Publish title" }),
    ).toHaveCount(0);
    const response = await reader.request.post(endpoint, {
      headers: { origin: admin },
      data: {
        action: "publish",
        revision: title.updatedAt.toISOString(),
        confirmed: true,
      },
    });
    expect(response.status()).toBe(403);
  } finally {
    await readerContext.close();
  }

  const stale = await context.newPage();
  await stale.goto(path);
  await expect(stale.getByLabel("Title", { exact: true })).toHaveValue(
    title.title,
  );
  await stale
    .getByLabel("Title", { exact: true })
    .fill("Stale catalogue title");
  const edited = `Edited ${title.title}`;
  await page.getByRole("checkbox", { name: "Anime", exact: true }).uncheck();
  await page.getByLabel("Title", { exact: true }).fill(edited);
  await page
    .getByRole("button", { name: "Classification", exact: true })
    .click();
  await page.getByRole("button", { name: "Add Action", exact: true }).click();
  await page
    .getByRole("button", { name: "Discovery keywords", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Add Alien Invasion", exact: true })
    .click();
  await expect(
    page.getByRole("list", { name: "Selected keywords" }),
  ).toContainText("Alien Invasion");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Catalogue changes saved.")).toBeVisible();
  const savedTaxonomy = await db.title.findUniqueOrThrow({
    where: { id: title.id },
    include: {
      genres: { include: { genre: true } },
      keywords: { include: { keyword: true } },
    },
  });
  expect(savedTaxonomy.genres.map(({ genre }) => genre.stableId)).toContain(
    "genres:action",
  );
  expect(
    savedTaxonomy.keywords.map(({ keyword }) => keyword.stableId),
  ).toContain("keywords:alien-invasion");
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await titleField.fill("Another edit");
  await expect(
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  await titleField.fill(edited);
  await expect(save).toBeDisabled();
  await stale.getByRole("button", { name: "Save changes" }).click();
  await expect(
    stale.getByRole("button", { name: "Reload title" }),
  ).toBeVisible();

  await page.bringToFront();
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Approve review" }).click();
  await expect(
    page.getByRole("button", { name: "Approve review" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Publish title" }),
  ).toBeDisabled();
  const approved = await db.title.findUniqueOrThrow({
    where: { id: title.id },
  });
  expect(approved.isAnime).toBe(false);
  expect(approved.originalTitle).toBe("Original fixture title");
  const rejected = await page.request.post(endpoint, {
    headers: { origin: admin },
    data: {
      action: "publish",
      revision: approved.updatedAt.toISOString(),
      confirmed: true,
    },
  });
  expect(rejected.status()).toBe(409);
  expect(await rejected.json()).toMatchObject({
    blockers: ["POSTER_REQUIRED"],
  });

  // Storage and activation are tested by the processor and native Worker suites.
  // Seed their persisted output here to test its browser and publication boundary.
  const { asset, version } = await db.$transaction(async (tx) => {
    const asset = await tx.mediaAsset.create({
      data: { titleId: title.id, purpose: "POSTER", sourceType: "POSTER" },
    });
    const version = await tx.mediaAssetVersion.create({
      data: {
        id: randomUUID(),
        mediaAssetId: asset.id,
        processingProfile: "poster",
        processingVersion: "v1",
        status: "PENDING",
        selectionRevision: 0,
      },
    });
    const identity = {
      ownerId: title.id,
      ownerType: "TITLE",
      mediaAssetId: asset.id,
      mediaAssetVersionId: version.id,
    } as const;
    await tx.mediaVariant.createMany({
      data: (["CARD", "MASTER"] as const).map((type) => ({
        versionId: version.id,
        type,
        objectKey: catalogueObjectKey(identity, type, "webp"),
        width: 320,
        height: 480,
        mimeType: "image/webp",
        byteSize: 100,
        contentHash: "a".repeat(64),
      })),
    });
    return { asset, version };
  });
  await page.getByRole("button", { name: "Check readiness" }).click();
  await expect(page.getByText("The title poster is processing.")).toBeVisible();
  await db.$transaction(async (tx) => {
    await tx.mediaAssetVersion.update({
      where: { id: version.id },
      data: { status: "READY", activatedAt: new Date() },
    });
    await tx.mediaAsset.update({
      where: { id: asset.id },
      data: { currentVersionId: version.id },
    });
  });
  await expect(page.getByText("Publication requirements met.")).toBeVisible();
  await page.getByRole("button", { name: "Publish title" }).click();
  await expect(page.getByText("This title is public.")).toBeVisible();
  expect((await page.request.get(publicUrl)).status()).toBe(200);
  await page.getByRole("button", { name: "Unpublish" }).click();
  await expect(
    page.getByRole("button", { name: "Publish title" }),
  ).toBeVisible();
  expect((await page.request.get(publicUrl)).status()).toBe(404);

  await page.getByRole("button", { name: "Delete title", exact: true }).click();
  await expect(page).toHaveURL(/visibility=deleted/);
  await expect(page.getByRole("row").filter({ hasText: edited })).toContainText(
    "Deleted",
  );
  await page.goto("/content/catalogue");
  await expect(page.getByRole("link", { name: edited })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Catalogue view" }).click();
  await page.getByRole("option", { name: "Deleted titles" }).click();
  await page.getByRole("button", { name: "Apply filters" }).click();
  const deleted = page.getByRole("row").filter({ hasText: edited });
  await deleted.getByRole("button", { name: "Restore title" }).click();
  await expect(deleted).toHaveCount(0);
  await page.goto(path);
  await expect(
    page.getByRole("button", { name: "Publish title" }),
  ).toBeVisible();
  expect((await page.request.get(publicUrl)).status()).toBe(404);

  await page.goto(`/system/audit?q=${title.id}`);
  await page
    .getByRole("link", { name: "catalogue.title.published", exact: true })
    .click();
  await expect(page.getByText(owner.userId, { exact: false })).toBeVisible();
  await expect(page.getByText('"after": "PUBLISHED"')).toBeVisible();
});

test("the operations and dashboard views reflect audited media pauses", async ({
  context,
  page,
}) => {
  await signIn(context, "TECHNICAL_ADMIN");
  await page.goto("/operations/jobs");
  await expect(
    page.getByRole("heading", { name: "Catalogue operations" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Media controls" }).click();
  const maintenance = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: /^maintenance$/i }),
  });
  await maintenance.getByText("Pause maintenance", { exact: true }).click();
  await maintenance.getByLabel("Reason").fill("Browser test maintenance pause");
  await maintenance.getByRole("checkbox").check();
  await maintenance.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(
    page.getByText("The control was updated and recorded in the audit log."),
  ).toBeVisible();
  await page.goto("/dashboard");
  await expect(
    page.getByText("maintenance paused.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", {
      name: "system.catalogue_media.pause_changed",
      exact: true,
    }),
  ).toBeVisible();
});
