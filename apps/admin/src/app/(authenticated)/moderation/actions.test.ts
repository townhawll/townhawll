import { beforeEach, expect, it, vi } from "vitest";
import { PermissionRequiredError } from "@townhawll/auth/permissions";
import { requireCurrentPermission } from "@/lib/current-staff";
import { moderationAdmin } from "@townhawll/content/moderation-admin";
import { refresh } from "next/cache";
import { submitModerationCommand } from "./actions";

vi.mock("@/lib/current-staff", () => ({ requireCurrentPermission: vi.fn() }));
vi.mock("@townhawll/content/moderation-admin", () => ({
  moderationAdmin: { enforce: vi.fn(), revoke: vi.fn(), updateReport: vi.fn() },
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));

const actor = {
  accountStatus: "ACTIVE",
  userId: "moderator",
  email: "fixture@example.test",
  username: null,
  name: null,
  roles: ["MODERATOR"],
  permissions: new Set(),
} satisfies Awaited<ReturnType<typeof requireCurrentPermission>>;

function confirmed() {
  const data = new FormData();
  data.set("confirm", "yes");
  data.set("reason", "Confirmed moderation reason.");
  data.set("operationId", "ea896c75-982b-46ad-bcfc-74dac8f95060");
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireCurrentPermission).mockResolvedValue(actor);
});

it("rejects unauthorized requests before calling a moderation service", async () => {
  vi.mocked(requireCurrentPermission).mockRejectedValueOnce(
    new PermissionRequiredError("Access denied."),
  );
  await expect(
    submitModerationCommand(
      { kind: "note", reportId: "report" },
      {},
      new FormData(),
    ),
  ).rejects.toMatchObject({ name: "PermissionRequiredError" });
  expect(moderationAdmin.updateReport).not.toHaveBeenCalled();
  expect(moderationAdmin.enforce).not.toHaveBeenCalled();
});

it("validates the expiration and requires confirmation before enforcement", async () => {
  const command = {
    kind: "enforce",
    type: "BAN",
    targetId: "target",
    temporary: true,
  } as const;
  await expect(
    submitModerationCommand(command, {}, new FormData()),
  ).resolves.toHaveProperty("error", expect.stringContaining("Confirm"));
  const data = confirmed();
  data.set("expiresAt", "2026-02-30T12:00");
  await expect(
    submitModerationCommand(command, {}, data),
  ).resolves.toHaveProperty(
    "error",
    expect.stringContaining("valid expiration"),
  );
  expect(moderationAdmin.enforce).not.toHaveBeenCalled();
});

it("forwards a confirmed action and report resolution and refreshes the current page", async () => {
  vi.mocked(moderationAdmin.enforce).mockResolvedValue({ id: "action" });
  const data = confirmed();
  data.set("resolveReport", "yes");
  data.set("userFacingReason", "Please mark spoilers.");
  await expect(
    submitModerationCommand(
      {
        kind: "enforce",
        type: "HIDE_REVIEW",
        targetId: "review",
        reportId: "report",
      },
      {},
      data,
    ),
  ).resolves.toEqual({ ok: true });
  expect(moderationAdmin.enforce).toHaveBeenCalledWith(actor, {
    type: "HIDE_REVIEW",
    targetId: "review",
    reportId: "report",
    reason: "Confirmed moderation reason.",
    operationId: "ea896c75-982b-46ad-bcfc-74dac8f95060",
    userFacingReason: "Please mark spoilers.",
    resolveReport: true,
  });
  expect(refresh).toHaveBeenCalledOnce();
});
