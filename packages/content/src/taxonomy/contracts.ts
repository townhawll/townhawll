import { z } from "zod";
import { KEYWORD_GROUPS } from "./index.ts";
export const taxonomyKindSchema = z.enum(["genres", "keywords"]);
export type TaxonomyKind = z.infer<typeof taxonomyKindSchema>;
export const taxonomyFieldsSchema = z.strictObject({
  name: z.string().trim().min(2).max(100),
  definition: z.string().trim().max(4000).nullable(),
  mediaTypes: z
    .array(z.enum(["MOVIE", "SERIES", "GAME"]))
    .min(1)
    .max(3)
    .refine((v) => new Set(v).size === v.length),
  aliases: z
    .array(z.string().trim().min(2).max(100))
    .max(20)
    .refine(
      (v) =>
        new Set(v.map((a) => a.normalize("NFKC").toLowerCase().trim())).size ===
        v.length,
    ),
  group: z.enum(KEYWORD_GROUPS.map((g) => g.id)).nullable(),
});
const reason = z.string().trim().min(10).max(500);
const target = z.strictObject({
  kind: taxonomyKindSchema,
  id: z.string().min(1).max(128),
  revision: z.number().int().nonnegative(),
});
export const taxonomyMutationSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"),
    kind: taxonomyKindSchema,
    slug: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(140),
    fields: taxonomyFieldsSchema,
    reason,
  }),
  target.extend({
    action: z.literal("update"),
    fields: taxonomyFieldsSchema,
    reason,
    confirmImpact: z.boolean(),
  }),
  target.extend({
    action: z.enum(["retire", "restore"]),
    reason,
    confirmed: z.literal(true),
  }),
  target.extend({
    action: z.literal("merge"),
    destinationId: z.string().min(1).max(128),
    destinationRevision: z.number().int().nonnegative(),
    impactVersion: z.string().regex(/^[a-f0-9]{64}$/),
    reason,
    confirmed: z.literal(true),
  }),
]);
export const taxonomyQuerySchema = z.strictObject({
  kind: taxonomyKindSchema.default("genres"),
  query: z.string().trim().max(100).default(""),
  status: z.enum(["ALL", "ACTIVE", "RETIRED", "UNREVIEWED"]).default("ACTIVE"),
  mediaType: z.enum(["ALL", "MOVIE", "SERIES", "GAME"]).default("ALL"),
  group: z.enum(["ALL", ...KEYWORD_GROUPS.map((g) => g.id)]).default("ALL"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export const TAXONOMY_ERRORS = {
  RATE_LIMITED: "Too many requests. Wait a moment and try again.",
  AUTH_REQUIRED: "Your session expired. Sign in again.",
  FORBIDDEN: "You do not have permission to perform this taxonomy operation.",
  INVALID_INPUT: "Check the taxonomy fields, applicability and confirmation.",
  NOT_FOUND: "The taxonomy record is unavailable.",
  CONFLICT:
    "This record changed or a name/alias is already in use. Refresh and review the current record.",
  REFERENCED:
    "This change would invalidate existing title or draft selections. Remove or replace those selections first.",
  CONFIRM_IMPACT: "Review the impact and confirm this change before saving.",
  TOO_LARGE:
    "This change exceeds the synchronous limit (1,000 title associations or 100 drafts / 16 MiB of draft data). A separately reviewed resumable operation is required.",
  UNAVAILABLE:
    "The taxonomy operation could not be completed. No successful change was committed.",
} as const;
export class TaxonomyError extends Error {
  override name = "TaxonomyError";
  constructor(readonly code: keyof typeof TAXONOMY_ERRORS) {
    super(TAXONOMY_ERRORS[code]);
  }
}
export function taxonomySlug(name: string) {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
