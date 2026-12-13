"use server";

import {
  PERMISSION,
  PermissionRequiredError,
  StaffRequiredError,
  requirePermission,
} from "@townhawll/auth/permissions";
import {
  ModerationOperationError,
  actionPermission,
} from "@townhawll/content/moderation";
import { moderationAdmin } from "@townhawll/content/moderation-admin";
import { createLogger } from "@townhawll/observability/logger";
import { refresh } from "next/cache";

import { requireCurrentPermission } from "@/lib/current-staff";
import { actionLabels, isId, option, reportsPath } from "./ui";

type ActionType = keyof typeof actionLabels;
export type ModerationCommand =
  | {
      kind: "transition";
      reportId: string;
      status: "IN_REVIEW" | "RESOLVED" | "DISMISSED";
    }
  | { kind: "note"; reportId: string }
  | {
      kind: "enforce";
      type: ActionType;
      targetId: string;
      reportId?: string;
      temporary?: boolean;
    }
  | { kind: "revoke"; actionId: string };

export type ModerationResult = { ok?: true; error?: string };
const log = createLogger("admin.moderation");

function text(form: FormData, key: string) {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export async function submitModerationCommand(
  command: ModerationCommand,
  _previous: ModerationResult,
  form: FormData,
): Promise<ModerationResult> {
  const staff = await requireCurrentPermission(
    PERMISSION.MODERATION_READ,
    reportsPath,
  );

  try {
    const reason = text(form, "reason");
    switch (command.kind) {
      case "note": {
        requirePermission(staff.roles, PERMISSION.MODERATION_ACTION);
        await moderationAdmin.updateReport(staff, command.reportId, {
          action: "note",
          text: text(form, "note"),
        });
        break;
      }
      case "transition": {
        requirePermission(staff.roles, PERMISSION.MODERATION_ACTION);
        if (form.get("confirm") !== "yes")
          return { error: "Confirm this change before saving." };
        await moderationAdmin.updateReport(staff, command.reportId, {
          action: "transition",
          status: command.status,
          reason,
        });
        break;
      }
      case "enforce": {
        const type = option(command.type, actionLabels);
        if (!type || !isId(command.targetId))
          return { error: "Invalid enforcement target or action." };
        requirePermission(staff.roles, actionPermission(type));
        if (form.get("confirm") !== "yes")
          return { error: "Confirm this change before saving." };
        const isTimed =
          type === "RESTRICT" || (type === "BAN" && command.temporary);
        const value = text(form, "expiresAt");
        const expiresAt = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)
          ? new Date(`${value}:00Z`)
          : undefined;
        if (
          isTimed &&
          (!expiresAt ||
            !Number.isFinite(expiresAt.getTime()) ||
            expiresAt.toISOString().slice(0, 16) !== value)
        )
          return { error: "Enter a valid expiration date and time in UTC." };
        const note = text(form, "note");
        const userFacingReason = text(form, "userFacingReason");
        const operationId = text(form, "operationId");
        if (!operationId)
          return { error: "Reopen the confirmation and try again." };
        await moderationAdmin.enforce(staff, {
          type,
          reason,
          targetId: command.targetId,
          operationId,
          ...(command.reportId && { reportId: command.reportId }),
          ...(isTimed && expiresAt && { expiresAt }),
          ...(note && { internalNote: note }),
          ...(userFacingReason && { userFacingReason }),
          resolveReport: form.get("resolveReport") === "yes",
        });
        break;
      }
      case "revoke": {
        if (form.get("confirm") !== "yes")
          return { error: "Confirm this change before saving." };
        await moderationAdmin.revoke(staff, command.actionId, reason);
        break;
      }
      default:
        return { error: "Unknown moderation action." };
    }
    refresh();
    return { ok: true };
  } catch (error) {
    if (
      error instanceof PermissionRequiredError ||
      error instanceof StaffRequiredError
    )
      return { error: "You do not have permission to perform this action." };
    if (error instanceof ModerationOperationError)
      return { error: error.message };
    if (error instanceof Error && error.name === "ZodError")
      return { error: "Check the required fields and try again." };
    log.error(
      { event: "moderation_action_failed" },
      "Could not save moderation action.",
    );
    return { error: "Could not save this action. Refresh and try again." };
  }
}
