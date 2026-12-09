"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION } from "@townhawll/auth/permissions";
import { createStaffAdministration } from "@townhawll/auth/staff-administration";
import { getOrCreateRequestId } from "@townhawll/observability/context";
import { createLogger, serializeSafeError } from "@townhawll/observability";
import { requireCurrentPermission } from "@/lib/current-staff";

const logger = createLogger("admin.staff");
const path = "/system/staff";

export async function saveStaffRoles(form: FormData) {
  const staff = await requireCurrentPermission(PERMISSION.STAFF_READ, path);
  const requestId = getOrCreateRequestId(await headers());
  const userId = form.get("userId");
  if (typeof userId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(userId))
    redirect(path);
  let result: string;
  try {
    const service = await createStaffAdministration(appendAuditEvent);
    result = await service.change(
      staff.userId,
      {
        userId,
        expectedRoles: form.getAll("expectedRole"),
        roles: form.getAll("role"),
        confirmed: form.get("confirmed") === "yes",
      },
      requestId,
    );
  } catch (error) {
    logger.error(
      {
        event: "staff.role_change_failed",
        requestId,
        errorType: serializeSafeError(error).type,
      },
      "Staff role change could not be saved.",
    );
    result = "error";
  }
  if (result === "revoked" && userId !== staff.userId)
    redirect(`${path}?notice=revoked`);
  if (userId === staff.userId && ["updated", "revoked"].includes(result))
    redirect("/dashboard");
  redirect(`${path}/${userId}?notice=${result}`);
}
