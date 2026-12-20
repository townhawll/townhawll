"use server";

import { after } from "next/server";

import { PERMISSION } from "@townhawll/auth/permissions";
import {
  requestOperationalMediaRetry,
  setCatalogueMediaControl,
} from "@townhawll/content/catalogue-operations";
import { createLogger } from "@townhawll/observability";
import { getOrCreateRequestId } from "@townhawll/observability/context";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireCurrentAllPermissions } from "@/lib/current-staff";

const logger = createLogger("admin.operations");

export async function retryMedia(form: FormData) {
  const path = "/operations/jobs";
  const staff = await requireCurrentAllPermissions(
    [PERMISSION.OPERATIONS_READ, PERMISSION.OPERATIONS_RETRY_JOB],
    path,
  );
  const requestId = getOrCreateRequestId(await headers());
  const operationId = form.get("operation");
  let outcome = "invalid";
  if (typeof operationId === "string" && form.get("confirmed") === "yes") {
    try {
      outcome = await requestOperationalMediaRetry(
        staff,
        operationId,
        requestId,
        after,
      );
    } catch {
      outcome = "error";
      logger.error(
        { event: "catalogue_media.manual_retry_failed", requestId },
        "Media retry could not be recorded.",
      );
    }
  }
  redirect(`${path}?notice=${outcome}`);
}

export async function changeMediaSwitch(form: FormData) {
  const path = "/system/kill-switches";
  const staff = await requireCurrentAllPermissions(
    [PERMISSION.OPERATIONS_READ, PERMISSION.SYSTEM_MANAGE_KILL_SWITCHES],
    path,
  );
  const requestId = getOrCreateRequestId(await headers());
  const revision = form.get("revision");
  const paused = form.get("paused");
  let outcome = "invalid";
  if (
    form.get("confirmed") === "yes" &&
    (paused === "true" || paused === "false") &&
    typeof revision === "string" &&
    /^\d{1,10}$/.test(revision)
  ) {
    try {
      outcome = await setCatalogueMediaControl(
        staff,
        {
          key: form.get("key"),
          paused: paused === "true",
          revision: Number(revision),
          reason: form.get("reason"),
        },
        requestId,
      );
    } catch {
      outcome = "error";
      logger.error(
        { event: "catalogue_media.switch_change_failed", requestId },
        "Media switch change could not be recorded.",
      );
    }
  }
  redirect(`${path}?notice=${outcome}`);
}
