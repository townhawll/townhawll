"use server";

import {
  AccountUnavailableError,
  CommunityRestrictedError,
  AuthenticationRequiredError,
  EmailVerificationRequiredError,
} from "@townhawll/auth/guards";
import type { ReportInput } from "@townhawll/content/report-contracts";
import {
  ReportSubmissionError,
  submitReport,
} from "@townhawll/content/reports";
import { db } from "@townhawll/db";
import { createLogger } from "@townhawll/observability/logger";

import { getCurrentSession } from "@/lib/current-user";

const logger = createLogger("web.reports");

export async function submitReportAction(input: ReportInput) {
  try {
    await submitReport(db, await getCurrentSession(), input);
    return { ok: true } as const;
  } catch (error) {
    if (error instanceof ReportSubmissionError)
      return { ok: false, error: error.message } as const;
    if (error instanceof AuthenticationRequiredError)
      return { ok: false, error: "Sign in to submit a report." } as const;
    if (error instanceof EmailVerificationRequiredError)
      return {
        ok: false,
        error: "Verify your email before submitting a report.",
      } as const;
    if (error instanceof CommunityRestrictedError)
      return { ok: false, error: error.message } as const;
    if (error instanceof AccountUnavailableError)
      return {
        ok: false,
        error: "Your account cannot submit reports.",
      } as const;
    if (error instanceof Error && error.name === "ZodError")
      return {
        ok: false,
        error: "Check your reason and explanation and try again.",
      } as const;
    logger.error(
      { event: "report_submission_failed" },
      "Could not submit a report.",
    );
    return {
      ok: false,
      error: "Could not submit your report. Please try again.",
    } as const;
  }
}
