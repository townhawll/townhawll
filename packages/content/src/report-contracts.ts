import { z } from "zod";

import { canonicalIdSchema } from "./contracts.ts";

export const reportExplanationLimit = 1_000;
export const reportTargetLabels = {
  PROFILE: "profile",
  REVIEW: "review",
  COLLECTION: "collection",
  TITLE: "title",
} as const;
export const reportReasonLabels = {
  SPAM: "Spam or misleading content",
  HARASSMENT: "Harassment or bullying",
  HATE_SPEECH: "Hate speech",
  INAPPROPRIATE: "Inappropriate or offensive content",
  UNMARKED_SPOILERS: "Unmarked spoilers",
  IMPERSONATION: "Impersonation",
  INCORRECT_INFORMATION: "Incorrect catalogue information",
  OTHER: "Other",
} as const;

const targetType = z.enum(["PROFILE", "REVIEW", "COLLECTION", "TITLE"]);
const reason = z.enum([
  "SPAM",
  "HARASSMENT",
  "HATE_SPEECH",
  "INAPPROPRIATE",
  "UNMARKED_SPOILERS",
  "IMPERSONATION",
  "INCORRECT_INFORMATION",
  "OTHER",
]);

export const reportReasonsByTarget = {
  PROFILE: [
    "SPAM",
    "HARASSMENT",
    "HATE_SPEECH",
    "INAPPROPRIATE",
    "IMPERSONATION",
    "OTHER",
  ],
  REVIEW: [
    "SPAM",
    "HARASSMENT",
    "HATE_SPEECH",
    "INAPPROPRIATE",
    "UNMARKED_SPOILERS",
    "OTHER",
  ],
  COLLECTION: [
    "SPAM",
    "HARASSMENT",
    "HATE_SPEECH",
    "INAPPROPRIATE",
    "UNMARKED_SPOILERS",
    "OTHER",
  ],
  TITLE: ["INCORRECT_INFORMATION", "INAPPROPRIATE", "OTHER"],
} satisfies Record<
  z.infer<typeof targetType>,
  readonly z.infer<typeof reason>[]
>;

export const submitReportSchema = z
  .strictObject({
    targetType,
    targetId: canonicalIdSchema,
    reason,
    explanation: z.string().trim().max(reportExplanationLimit).optional(),
  })
  .superRefine((input, ctx) => {
    const allowed: readonly z.infer<typeof reason>[] =
      reportReasonsByTarget[input.targetType];
    if (!allowed.includes(input.reason))
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Choose a reason for this type of report.",
      });
    if (input.reason === "OTHER" && !input.explanation)
      ctx.addIssue({
        code: "custom",
        path: ["explanation"],
        message: "Add an explanation when you choose Other.",
      });
  });

export type ReportInput = z.input<typeof submitReportSchema>;
export type ReportTarget = Pick<ReportInput, "targetType" | "targetId">;
