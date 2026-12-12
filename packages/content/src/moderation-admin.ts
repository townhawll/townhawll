import type { PrismaClient } from "@townhawll/db/runtime-client";

import {
  applyModerationAction,
  getEnforcementAction,
  getModerationReport,
  listEnforcementHistory,
  listModerationReports,
  listRelatedModerationReports,
  listReportTransitions,
  readModerationAccount,
  revokeModerationAction,
  updateModerationReport,
} from "./moderation.ts";

function withDatabase<Args extends unknown[], Result>(
  operation: (db: PrismaClient, ...args: Args) => Promise<Result>,
) {
  return async (...args: Args) =>
    operation((await import("@townhawll/db")).db, ...args);
}

export const moderationAdmin = {
  listReports: withDatabase(listModerationReports),
  report: withDatabase(getModerationReport),
  relatedReports: withDatabase(listRelatedModerationReports),
  transitions: withDatabase(listReportTransitions),
  account: withDatabase(readModerationAccount),
  listHistory: withDatabase(listEnforcementHistory),
  action: withDatabase(getEnforcementAction),
  updateReport: withDatabase(updateModerationReport),
  enforce: withDatabase(applyModerationAction),
  revoke: withDatabase(revokeModerationAction),
};
