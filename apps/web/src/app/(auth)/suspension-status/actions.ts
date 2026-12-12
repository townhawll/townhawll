"use server";

import {
  issueSuspensionCode,
  readSuspensionWithCode,
  suspensionEmailSchema,
} from "@townhawll/auth/account-health";
import { db } from "@townhawll/db";
import { sendSuspensionStatusEmail } from "@townhawll/email";
import { createLogger } from "@townhawll/observability";
import { headers } from "next/headers";
import { after } from "next/server";

import { getClientIp } from "@/lib/client-ip";

const log = createLogger("web");

type RequestState = { error?: string; sent?: true };
type VerifyState = {
  error?: string;
  result?: NonNullable<Awaited<ReturnType<typeof readSuspensionWithCode>>>;
};

export async function requestStatusCode(
  _state: RequestState,
  form: FormData,
): Promise<RequestState> {
  const email = suspensionEmailSchema.safeParse(form.get("email"));
  if (!email.success) return { error: "Enter a valid email address." };
  const ip = getClientIp(await headers());
  after(async () => {
    try {
      const result = await issueSuspensionCode(db, email.data, ip);
      if (result)
        await sendSuspensionStatusEmail({
          email: result.email,
          code: result.code,
          idempotencyKey: `suspension-status/${result.tokenHash}`,
        });
    } catch {
      log.warn({ event: "suspension_status_code_request_failed" });
    }
  });
  return { sent: true };
}

export async function verifyStatusCode(
  _state: VerifyState,
  form: FormData,
): Promise<VerifyState> {
  const code = form.get("code");
  try {
    if (typeof code === "string" && code.length <= 80) {
      const result = await readSuspensionWithCode(
        db,
        code,
        getClientIp(await headers()),
      );
      if (result) return { result };
    }
  } catch {
    log.warn({ event: "suspension_status_code_check_failed" });
  }
  return {
    error: "Could not verify that code. Request a new code and try again.",
  };
}
