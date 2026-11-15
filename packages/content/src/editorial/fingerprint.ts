import { createHash } from "node:crypto";
import type { DuplicateCheckResult } from "../contracts.ts";
export function duplicateFingerprint(duplicates: DuplicateCheckResult) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        exact: duplicates.exact,
        possible: duplicates.possible,
        truncated: duplicates.truncated,
      }),
    )
    .digest("hex");
}
