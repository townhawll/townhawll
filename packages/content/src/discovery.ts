import type { StaffContext } from "@townhawll/auth/staff-context";
import { takeRateLimit, type RateLimitResult } from "@townhawll/cache";
import { ProviderHttpError } from "@townhawll/integrations/http";
import {
  providerIdentityKey,
  steamAppIdentitySchema,
} from "@townhawll/integrations/identity";
import { createLogger } from "@townhawll/observability/logger";
import { appendAuditEvent } from "@townhawll/audit/server";
import { requireImportCreation } from "./authorization.ts";
import { createIngestionRepository } from "./repository.ts";
import type { DuplicateLookupInput } from "./duplicates.ts";
import type { DuplicateCheckResult } from "./contracts.ts";
import {
  CatalogueDiscoveryError,
  discoverySearchSchema,
  discoveryRequestSchema,
  type DiscoverySearchPage,
  type QuickPreview,
  type GenerateCandidateResult,
} from "./discovery-contracts.ts";
import {
  providerDiscovery,
  summaryDuplicateInput,
  summarizeProviderTitle,
  type DiscoveryProviders,
} from "./discovery-providers.ts";
import { createDiscoverySource } from "./discovery-source.ts";
import { validateReviewCandidate } from "./validation.ts";
import { EditorialDraftError } from "./editorial/contracts.ts";
import { duplicateFingerprint } from "./editorial/fingerprint.ts";
import { gameImportSuggestion } from "./editorial/game-import-classification.ts";

interface Dependencies {
  findWorkingDraft?: (
    staff: StaffContext,
    identity: import("@townhawll/integrations/identity").ProviderIdentity,
    requestId: string,
  ) => Promise<{ id: string } | null>;
  persistCandidate?: (
    staff: StaffContext,
    handoff: import("./discovery-contracts.ts").EditorialCandidateHandoff,
    requestId: string,
  ) => Promise<{ id: string; reused: boolean }>;
  requireStaff(): Promise<StaffContext>;
  secret(): string;
  providers?: DiscoveryProviders;
  duplicates?: (input: DuplicateLookupInput) => Promise<DuplicateCheckResult>;
  rateLimit?: (input: {
    namespace: string;
    signal: string;
    limit: number;
    windowSeconds: number;
  }) => Promise<RateLimitResult>;
  recordGenerated?: (
    staff: StaffContext,
    targetId: string,
    requestId: string,
  ) => Promise<unknown>;
  now?: () => number;
  logger?: Pick<ReturnType<typeof createLogger>, "warn" | "error">;
}
export function createCatalogueDiscoveryService(dependencies: Dependencies) {
  const now = dependencies.now ?? Date.now;
  const sources = createDiscoverySource(() => dependencies.secret(), now);
  const providers = dependencies.providers ?? providerDiscovery;
  const logger = dependencies.logger ?? createLogger("content.discovery");
  async function duplicates(input: DuplicateLookupInput, signal?: AbortSignal) {
    try {
      const result = dependencies.duplicates
        ? await dependencies.duplicates(input)
        : await import("@townhawll/db").then(({ db }) =>
            createIngestionRepository(db).checkDuplicates(input),
          );
      if (signal?.aborted) throw new CatalogueDiscoveryError("CANCELLED");
      return result;
    } catch (error) {
      if (error instanceof CatalogueDiscoveryError) throw error;
      throw new CatalogueDiscoveryError("CHECK_FAILED");
    }
  }
  async function run<T>(
    action: "search" | "check" | "generate",
    requestId: string,
    signal: AbortSignal | undefined,
    execute: (staff: StaffContext) => Promise<T>,
  ): Promise<T> {
    const staff = await dependencies.requireStaff();
    try {
      try {
        requireImportCreation(staff);
      } catch {
        throw new CatalogueDiscoveryError("FORBIDDEN");
      }
      if (signal?.aborted) throw new CatalogueDiscoveryError("CANCELLED");
      const limit = await (dependencies.rateLimit ?? takeRateLimit)({
        namespace: `catalogue-discovery:${action}`,
        signal: staff.userId,
        limit: action === "generate" ? 5 : action === "search" ? 30 : 60,
        windowSeconds: 60,
      });
      if (!limit.allowed) throw new CatalogueDiscoveryError("RATE_LIMITED");
      const result = await execute(staff);
      if (signal?.aborted) throw new CatalogueDiscoveryError("CANCELLED");
      return result;
    } catch (error) {
      if (error instanceof EditorialDraftError) throw error;
      const safe =
        error instanceof CatalogueDiscoveryError
          ? error
          : error instanceof ProviderHttpError
            ? new CatalogueDiscoveryError(
                error.code === "CANCELLED"
                  ? "CANCELLED"
                  : error.code === "INVALID_REQUEST"
                    ? "INVALID_INPUT"
                    : error.status === 404
                      ? "NOT_FOUND"
                      : "PROVIDER_UNAVAILABLE",
              )
            : new CatalogueDiscoveryError("UNEXPECTED");
      if (
        ["PROVIDER_UNAVAILABLE", "CHECK_FAILED", "UNEXPECTED"].includes(
          safe.code,
        )
      )
        logger.error(
          {
            event: "catalogue.discovery.failed",
            action,
            userId: staff.userId,
            requestId,
            code: safe.code,
          },
          "Catalogue discovery failed.",
        );
      throw safe;
    }
  }
  const blocked = (
    result: DuplicateCheckResult,
    decision?: { titleIds: string[]; reason: string },
  ) =>
    result.exact.length > 0 ||
    result.truncated ||
    (result.possible.length > 0 &&
      (!decision ||
        result.possible.some(
          (match) => !decision.titleIds.includes(match.titleId),
        )));
  return {
    search(
      input: unknown,
      requestId: string,
      signal?: AbortSignal,
    ): Promise<DiscoverySearchPage> {
      return run("search", requestId, signal, async (staff) => {
        const parsed = discoverySearchSchema.safeParse(input);
        if (!parsed.success) throw new CatalogueDiscoveryError("INVALID_INPUT");
        const value = parsed.data;
        if (value.mode === "id") {
          const summary = await providers.lookup(value.type, value.id, signal);
          return {
            results: summary
              ? [{ summary, source: sources.issue(summary, staff.userId) }]
              : [],
            nextPage: null,
            page: 1,
          };
        }
        const result = await providers.search(
          value.type,
          value.query,
          value.page,
          signal,
        );
        return {
          results: result.summaries.map((summary) => ({
            summary,
            source: sources.issue(summary, staff.userId),
          })),
          nextPage: result.nextPage,
          page: value.page,
        };
      });
    },
    check(
      source: string,
      requestId: string,
      signal?: AbortSignal,
    ): Promise<QuickPreview> {
      return run("check", requestId, signal, async (staff) => {
        const summary = sources.verify(source, staff.userId);
        const matches = await duplicates(
          summaryDuplicateInput(summary),
          signal,
        );
        const workingDraft = matches.exact.length
          ? null
          : await dependencies.findWorkingDraft?.(
              staff,
              summary.identity,
              requestId,
            );
        return {
          ...(workingDraft ? { workingDraft: { id: workingDraft.id } } : {}),
          summary,
          duplicates: matches,
          checkedAt: new Date(now()).toISOString(),
        };
      });
    },
    generate(
      source: string,
      requestId: string,
      signal?: AbortSignal,
      distinctTitle?: unknown,
    ): Promise<GenerateCandidateResult> {
      return run("generate", requestId, signal, async (staff) => {
        const parsed = discoveryRequestSchema.safeParse({
          action: "generate",
          source,
          ...(distinctTitle !== undefined ? { distinctTitle } : {}),
        });
        if (!parsed.success || parsed.data.action !== "generate")
          throw new CatalogueDiscoveryError("INVALID_INPUT");
        const decision = parsed.data.distinctTitle;
        const summary = sources.verify(source, staff.userId);
        const initial = await duplicates(
          summaryDuplicateInput(summary),
          signal,
        );
        const working = initial.exact.length
          ? null
          : await dependencies.findWorkingDraft?.(
              staff,
              summary.identity,
              requestId,
            );
        if (working)
          return { status: "draft", draftId: working.id, reused: true };
        if (blocked(initial, decision))
          return {
            status: "blocked",
            preview: {
              summary,
              duplicates: initial,
              checkedAt: new Date(now()).toISOString(),
            },
          };
        const candidate = await providers.details(summary, signal);
        if (!candidate) throw new CatalogueDiscoveryError("NOT_FOUND");
        if (
          providerIdentityKey(candidate.title.identity) !==
            providerIdentityKey(summary.identity) ||
          candidate.title.type !== summary.type
        )
          throw new CatalogueDiscoveryError("PROVIDER_UNAVAILABLE");
        const checkGameSupport = (
          gameSupplement?: Awaited<
            ReturnType<DiscoveryProviders["supplement"]>
          >,
        ) => {
          const suggestion = gameImportSuggestion({
            source: candidate,
            ...(gameSupplement && { gameSupplement }),
          });
          if (suggestion && !suggestion.supported)
            throw new EditorialDraftError(
              suggestion.reason === "UNOFFICIAL_MOD"
                ? "GAME_MOD_UNSUPPORTED"
                : "GAME_BUNDLE_UNSUPPORTED",
            );
        };
        checkGameSupport();
        const steamIdentities = new Set(
          [
            ...candidate.title.mappings.map((mapping) => mapping.identity),
            ...("game" in candidate &&
            candidate.game.confirmedSteamIdentities.state === "known"
              ? candidate.game.confirmedSteamIdentities.value
              : []),
          ]
            .filter(
              (identity) => steamAppIdentitySchema.safeParse(identity).success,
            )
            .map(providerIdentityKey),
        );
        const gameSupplement =
          "game" in candidate && steamIdentities.size === 1
            ? await providers.supplement(candidate, signal)
            : undefined;
        if (gameSupplement) checkGameSupport(gameSupplement);
        const final = await duplicates(
          {
            canonical: {
              title: candidate.title.title,
              type: candidate.title.type,
            },
            candidate,
            ...(gameSupplement ? { gameSupplement } : {}),
          },
          signal,
        );
        if (blocked(final, decision))
          return {
            status: "blocked",
            preview: {
              summary: summarizeProviderTitle(candidate.title),
              duplicates: final,
              checkedAt: new Date(now()).toISOString(),
            },
          };
        const validation = validateReviewCandidate({
          candidate,
          ...(gameSupplement ? { gameSupplement } : {}),
        });
        if (
          steamIdentities.size === 1 &&
          "game" in candidate &&
          !gameSupplement
        ) {
          validation.warnings.push({
            code: "STEAM_SUPPLEMENT_UNAVAILABLE",
            path: "gameSupplement",
          });
          validation.missing.push("gameSupplement");
        }
        if (
          validation.errors.some((issue) => issue.code === "INVALID_CANDIDATE")
        )
          throw new CatalogueDiscoveryError("PROVIDER_UNAVAILABLE");
        if (signal?.aborted) throw new CatalogueDiscoveryError("CANCELLED");
        const targetId = `${summary.identity.provider}_${summary.identity.entity}_${summary.identity.id}`;
        if (dependencies.persistCandidate) {
          const draft = await dependencies.persistCandidate(
            staff,
            {
              version: 1,
              kind: "UNSAVED_EDITORIAL_CANDIDATE",
              generatedAt: new Date(now()).toISOString(),
              candidate,
              ...(gameSupplement ? { gameSupplement } : {}),
              validation,
              duplicates: final,
              ...(decision && final.possible.length
                ? {
                    duplicateResolution: {
                      fingerprint: duplicateFingerprint(final),
                      reason: decision.reason,
                    },
                  }
                : {}),
            },
            requestId,
          );
          return { status: "draft", draftId: draft.id, reused: draft.reused };
        }
        if (dependencies.recordGenerated)
          await dependencies.recordGenerated(staff, targetId, requestId);
        else {
          const { db } = await import("@townhawll/db");
          await appendAuditEvent(db, {
            actorId: staff.userId,
            actorRoles: [...staff.roles],
            action: "catalogue.candidate.generated",
            targetType: "providerTitle",
            targetId,
            result: "SUCCESS",
            requestId,
          });
        }
        return {
          status: "generated",
          handoff: {
            version: 1,
            kind: "UNSAVED_EDITORIAL_CANDIDATE",
            generatedAt: new Date(now()).toISOString(),
            candidate,
            ...(gameSupplement ? { gameSupplement } : {}),
            validation,
            duplicates: final,
          },
        };
      });
    },
  };
}
