import { staffRoleSchema } from "@townhawll/auth/permissions";
import { redactSensitiveFields } from "@townhawll/observability/redact";
import { z } from "zod";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const label = z.string().regex(/^[a-z][a-zA-Z0-9_.-]{1,99}$/);
export function change<T extends z.ZodType>(value: T) {
  return z.strictObject({ before: value.nullable(), after: value.nullable() });
}
// Extend this allowlist with each actual domain action; never accept arbitrary raw payloads.
export const auditChangesSchema = z.strictObject({
  franchise: z
    .strictObject({
      nameChanged: z.boolean().optional(),
      descriptionChanged: z.boolean().optional(),
      type: change(
        z.enum(["FRANCHISE", "SERIES", "SHARED_UNIVERSE"]),
      ).optional(),
      titleCount: z.number().int().nonnegative().optional(),
      hasCover: z.boolean().optional(),
      providerMappingCount: z.number().int().nonnegative().optional(),
      titleIds: z.array(id).max(100).optional(),
    })
    .optional(),
  editorialCollection: z
    .strictObject({
      nameChanged: z.boolean().optional(),
      descriptionChanged: z.boolean().optional(),
      titleCount: z.number().int().nonnegative().optional(),
      titleId: id.optional(),
      hasCover: z.boolean().optional(),
    })
    .optional(),
  biography: z
    .strictObject({
      personId: z.string().max(100),
      proposalId: z.uuid().nullable(),
      decision: z.enum(["ACCEPTED", "REJECTED"]),
    })
    .optional(),
  overview: z
    .strictObject({
      source: z.enum(["PROVIDER", "AI", "CUSTOM", "UNRESOLVED"]),
      operationId: z.uuid().nullable(),
      changed: z.boolean(),
    })
    .optional(),
  ageRatingOverride: z
    .strictObject({
      source: z.enum(["AUTOMATIC", "MANUAL"]),
      ...change(z.enum(["3+", "7+", "13+", "16+", "18+"])).shape,
      hasReason: z.boolean(),
      hasEvidence: z.boolean(),
    })
    .optional(),
  proposalDecision: z
    .strictObject({
      operationId: z.uuid(),
      field: z.enum(["overview", "genre", "keyword"]),
      genreId: z.string().max(150).nullable(),
      keywordId: z.string().max(150).nullable().optional(),
      decision: z.enum(["ACCEPTED", "REJECTED"]),
    })
    .optional(),
  enrichment: z
    .strictObject({
      task: z.enum([
        "OVERVIEW_GENRES",
        "KEYWORDS",
        "FRANCHISE_DISCOVERY",
        "BIOGRAPHY_RESEARCH",
      ]),
      draftId: z.uuid(),
      operationId: z.uuid(),
      model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,127}$/),
      credentialId: z
        .string()
        .regex(/^(?!gsk_)[a-z][a-z0-9_-]{0,47}$/)
        .nullable(),
    })
    .optional(),
  genreIds: change(
    z
      .array(
        z
          .string()
          .regex(/^genres:[a-z0-9-]+$/)
          .max(150),
      )
      .max(2000),
  ).optional(),
  keywordIds: change(
    z
      .array(
        z
          .string()
          .regex(/^keywords:[a-z0-9-]+$/)
          .max(150),
      )
      .max(2000),
  ).optional(),
  taxonomyImpact: z
    .strictObject({
      titles: z.number().int().nonnegative(),
      drafts: z.number().int().nonnegative(),
    })
    .optional(),
  taxonomyName: change(z.string().max(100)).optional(),
  taxonomyDefinition: change(z.string().max(4000)).optional(),
  taxonomyAliases: change(z.array(z.string().max(100)).max(20)).optional(),
  taxonomyMediaTypes: change(
    z.array(z.enum(["MOVIE", "SERIES", "GAME"])).max(3),
  ).optional(),
  taxonomyGroup: change(
    z.enum([
      "THEME",
      "SETTING_WORLD",
      "TONE_MOOD",
      "SCREEN_FORMAT",
      "GAME_GAMEPLAY",
    ]),
  ).optional(),
  taxonomyStatus: change(
    z.enum(["ACTIVE", "RETIRED", "UNREVIEWED"]),
  ).optional(),
  taxonomyIdentity: change(
    z
      .string()
      .regex(/^(genres|keywords):[a-z0-9-]+$/)
      .max(150),
  ).optional(),
  taxonomyMerge: z
    .strictObject({
      operationId: z.uuid(),
      sourceId: id,
      destinationId: id,
      titleAssociations: z.number().int().nonnegative(),
      drafts: z.number().int().nonnegative(),
      omittedAliases: z.array(z.string().max(100)).max(21),
    })
    .optional(),
  duplicateFingerprint: change(z.string().regex(/^[a-f0-9]{64}$/)).optional(),
  editorialStatus: change(z.enum(["WORKING", "READY", "DISCARDED"])).optional(),
  dismissedFranchiseLeads: change(z.number().int().min(0).max(1000)).optional(),
  revision: change(z.number().int().nonnegative()).optional(),
  currentStep: change(z.number().int().min(1).max(7)).optional(),
  status: change(
    z.enum(["PENDING", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED"]),
  ).optional(),
  attemptCount: change(
    z.number().int().nonnegative().max(2_147_483_647),
  ).optional(),
  resultTitleId: change(id).optional(),
  gameImport: z
    .strictObject({
      destination: z.enum([
        "TITLE",
        "GAME_VERSION",
        "GAME_EDITION",
        "GAME_ADD_ON",
      ]),
      parentTitleId: id.nullable(),
      resultId: id.optional(),
      draftId: z.uuid().optional(),
    })
    .optional(),
  mediaVersionId: change(id).optional(),
  mediaCleanup: z
    .strictObject({
      titleId: id,
      assetId: id,
      outcome: z.enum([
        "REQUESTED",
        "CLEANED",
        "ALREADY_CLEANED",
        "SKIPPED",
        "FAILED",
        "PARTIAL",
      ]),
      code: z
        .string()
        .regex(/^[A-Z][A-Z0-9_]{0,63}$/)
        .optional(),
      retryable: z.boolean().optional(),
    })
    .optional(),
  mediaPaused: change(z.boolean()).optional(),
  failureCode: change(z.string().regex(/^[A-Z][A-Z_]{1,63}$/)).optional(),
  publicationStatus: change(
    z.enum(["DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"]),
  ).optional(),
  deletedAt: change(z.iso.datetime()).optional(),
  catalogueFields: z
    .array(
      z
        .string()
        .regex(/^[a-z][a-zA-Z]+$/)
        .max(32),
    )
    .min(1)
    .max(25)
    .optional(),
  reviewStatus: change(
    z.enum(["NEEDS_REVIEW", "APPROVED", "REJECTED"]),
  ).optional(),
  moderation: z
    .strictObject({
      actionId: id.optional(),
      reportId: id.optional(),
      before: z
        .string()
        .regex(/^[A-Z_]{1,32}$/)
        .optional(),
      after: z
        .string()
        .regex(/^[A-Z_]{1,32}$/)
        .optional(),
      expiresAt: z.iso.datetime().optional(),
    })
    .optional(),
  roles: change(z.array(staffRoleSchema).max(5)).optional(),
});
export const auditEventSchema = z.strictObject({
  actorId: id,
  actorRoles: z.array(staffRoleSchema).max(5),
  action: label,
  targetType: label,
  targetId: id.nullable(),
  result: z.enum(["SUCCESS", "FAILURE", "DENIED"]),
  reason: z.string().trim().min(1).max(500).nullable().default(null),
  changes: auditChangesSchema.default({}),
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
});
export type AuditEventInput = z.input<typeof auditEventSchema>;

export function redactAuditReason(reason: string | null) {
  return (
    reason
      ?.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/_=.~-]{8,}/gi, "$1 [Redacted]")
      .replace(
        /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]+@/gi,
        "$1[Redacted]@",
      )
      .replace(
        /(\b(?:api[_ -]?key|(?:access|refresh|session)[_ -]?token|password|client[_ -]?secret|otp)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;]+)/gi,
        "$1[Redacted]",
      ) ?? null
  );
}

export function prepareAuditEvent(input: unknown) {
  // Strip recognized secrets at any depth before applying the strict field allowlist.
  const parsed = auditEventSchema.safeParse(redactSensitiveFields(input));
  if (!parsed.success) throw new Error("Invalid safe audit event.");
  if (
    /^(staff\.|moderation\.|system\.|featureFlag\.)/.test(parsed.data.action) &&
    !parsed.data.reason
  )
    throw new Error("This audit action requires a reason.");
  return {
    ...parsed.data,
    reason: redactAuditReason(parsed.data.reason)?.slice(0, 500) ?? null,
    actorRoles: [...new Set(parsed.data.actorRoles)],
  };
}
