import { hasPermission, PERMISSION } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { recordAuditEvent } from "@townhawll/audit/server";
import { takeRateLimit } from "@townhawll/cache";
import { createLogger } from "@townhawll/observability/logger";
import {
  taxonomyMutationSchema,
  taxonomyQuerySchema,
  taxonomyKindSchema,
  TaxonomyError,
} from "./contracts.ts";
import { createTaxonomyRepository, readTaxonomy } from "./repository.ts";
import {
  searchTaxonomy,
  generationTaxonomySnapshot,
  taxonomySelectionIssues,
  canonicalTaxonomySchema,
  type GenerationTaxonomySnapshot,
  type TaxonomyMediaType,
} from "./index.ts";
export { TaxonomyError } from "./contracts.ts";
export function createTaxonomyService(dependencies: {
  requireStaff: () => Promise<StaffContext>;
  repository?: ReturnType<typeof createTaxonomyRepository>;
  rateLimit?: typeof takeRateLimit;
}) {
  const logger = createLogger("content.taxonomy");
  const repository = async () =>
    dependencies.repository ??
    createTaxonomyRepository((await import("@townhawll/db")).db);
  async function staff(
    permission: (typeof PERMISSION)[keyof typeof PERMISSION],
  ) {
    const actor = await dependencies.requireStaff();
    if (
      actor.accountStatus !== "ACTIVE" ||
      !hasPermission(actor.roles, permission)
    )
      throw new TaxonomyError("FORBIDDEN");
    return actor;
  }
  return {
    async vocabulary() {
      await staff(PERMISSION.CONTENT_READ);
      return (await repository()).snapshot();
    },
    async generationVocabulary(
      type: TaxonomyMediaType,
      adminConfirmedAnime = false,
    ) {
      await staff(PERMISSION.CONTENT_CREATE);
      const snapshot = await (await repository()).snapshot();
      return generationTaxonomySnapshot(snapshot, type, adminConfirmedAnime);
    },
    async validateProposal(
      input: unknown,
      snapshot: GenerationTaxonomySnapshot,
      type: TaxonomyMediaType,
      adminConfirmedAnime = false,
    ) {
      await staff(PERMISSION.CONTENT_CREATE);
      const selection = canonicalTaxonomySchema.parse(input),
        current = await (await repository()).snapshot();
      return {
        snapshotVersion: snapshot.version,
        currentVersion: current.version,
        issues: [
          ...taxonomySelectionIssues(
            selection,
            type,
            adminConfirmedAnime,
            snapshot.terms,
          ),
          ...taxonomySelectionIssues(
            selection,
            type,
            adminConfirmedAnime,
            current.terms,
          ),
          ...(snapshot.version !== current.version
            ? [{ code: "TAXONOMY_SNAPSHOT_CHANGED", path: "canonicalTaxonomy" }]
            : []),
        ],
      };
    },
    async list(raw: unknown) {
      await staff(PERMISSION.TAXONOMY_READ);
      const query = taxonomyQuerySchema.safeParse(raw);
      if (!query.success) throw new TaxonomyError("INVALID_INPUT");
      const q = query.data,
        r = await repository(),
        snapshot = await r.snapshot();
      const all = searchTaxonomy(
        snapshot.terms.filter(
          (t) =>
            t.id.startsWith(q.kind + ":") &&
            (q.status === "ALL" || t.status === q.status) &&
            (q.mediaType === "ALL" || t.mediaTypes.includes(q.mediaType)) &&
            (q.group === "ALL" || t.group === q.group),
        ),
        q.query,
      );
      const items = await Promise.all(
        all.slice((q.page - 1) * 20, q.page * 20).map(async (term) => ({
          ...term,
          usage: await r.usage(q.kind, term.databaseId),
        })),
      );
      return {
        items,
        total: all.length,
        page: q.page,
        version: snapshot.version,
      };
    },
    async previewMerge(kind: unknown, id: string, destinationId: string) {
      await staff(PERMISSION.TAXONOMY_MERGE);
      const parsed = taxonomyKindSchema.safeParse(kind);
      if (
        !parsed.success ||
        !id ||
        !destinationId ||
        id.length > 128 ||
        destinationId.length > 128
      )
        throw new TaxonomyError("INVALID_INPUT");
      return (await repository()).previewMerge(parsed.data, id, destinationId);
    },
    async detail(kind: unknown, id: string) {
      const actor = await staff(PERMISSION.TAXONOMY_READ),
        parsed = taxonomyKindSchema.safeParse(kind);
      if (!parsed.success || !id || id.length > 128)
        throw new TaxonomyError("INVALID_INPUT");
      return (await repository()).detail(
        parsed.data,
        id,
        hasPermission(actor.roles, PERMISSION.AUDIT_READ),
      );
    },
    async mutate(input: unknown, requestId: string) {
      const actor = await dependencies.requireStaff();
      try {
        const parsed = taxonomyMutationSchema.safeParse(input);
        if (!parsed.success) throw new TaxonomyError("INVALID_INPUT");
        const permission =
          parsed.data.action === "create"
            ? PERMISSION.TAXONOMY_CREATE
            : parsed.data.action === "update"
              ? PERMISSION.TAXONOMY_UPDATE
              : parsed.data.action === "merge"
                ? PERMISSION.TAXONOMY_MERGE
                : PERMISSION.TAXONOMY_RETIRE;
        if (
          actor.accountStatus !== "ACTIVE" ||
          !hasPermission(actor.roles, permission)
        )
          throw new TaxonomyError("FORBIDDEN");
        const limit = await (dependencies.rateLimit ?? takeRateLimit)({
          namespace: "taxonomy-mutation",
          signal: actor.userId,
          limit: 30,
          windowSeconds: 60,
        });
        if (!limit.allowed) throw new TaxonomyError("RATE_LIMITED");
        return await (await repository()).mutate(actor, parsed.data, requestId);
      } catch (error) {
        if (error instanceof TaxonomyError) {
          if (error.code === "FORBIDDEN")
            try {
              await recordAuditEvent({
                actorId: actor.userId,
                actorRoles: [...actor.roles],
                action: "catalogue.taxonomy.denied",
                targetType: "taxonomy",
                targetId: null,
                result: "DENIED",
                requestId,
                changes: {
                  failureCode: { before: null, after: "UNAUTHORIZED" },
                },
              });
            } catch {
              logger.error(
                {
                  event: "taxonomy.denial_audit_failed",
                  requestId,
                  userId: actor.userId,
                },
                "Denied taxonomy attempt could not be audited.",
              );
            }
          throw error;
        }
        const code =
          error && typeof error === "object" && "code" in error
            ? String(error.code)
            : "";
        if (["P2002", "P2025", "23505", "23514", "P2004"].includes(code))
          throw new TaxonomyError("CONFLICT");
        logger.error(
          {
            event: "taxonomy.mutation.failed",
            requestId,
            userId: actor.userId,
          },
          "Taxonomy mutation rolled back.",
        );
        throw new TaxonomyError("UNAVAILABLE");
      }
    },
  };
}
// No runtime cache: every authorization, save and acceptance reads current PostgreSQL state.
// Persist this returned snapshot with future generation requests; never trust client-supplied snapshots.
export { readTaxonomy };
