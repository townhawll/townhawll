import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { createEditorialEnrichmentService } from "@townhawll/ai/editorial-server";
import { getStaffAccessBySessionToken } from "@townhawll/auth/staff-context";
import { loadAuthEnvironment } from "@townhawll/config/server-env";
import { createCatalogueDiscoveryService } from "@townhawll/content/discovery";
import { createEditorialService } from "@townhawll/content/editorial-server";
import {
  normalizeTitleSlugName,
  originalReleaseYear,
} from "@townhawll/content/title-slugs";

import { catalogueRoster } from "./catalogue-roster.ts";

const { values } = parseArgs({
  options: {
    prepare: { type: "boolean" },
    "retry-failed-ai": { type: "boolean" },
    title: { type: "string" },
    limit: { type: "string" },
  },
});
const limit =
  values.limit === undefined ? catalogueRoster.length : Number(values.limit);
if (!Number.isInteger(limit) || limit < 1 || limit > catalogueRoster.length)
  throw new Error("Choose a limit between 1 and the roster size.");

const selected = catalogueRoster
  .filter(
    ({ title }) =>
      !values.title ||
      normalizeTitleSlugName(title) === normalizeTitleSlugName(values.title),
  )
  .slice(0, limit);
if (selected.length === 0)
  throw new Error("No roster entry matches that title.");

class PreparationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function output(data: unknown) {
  console.log(JSON.stringify(data));
}

function errorCode(error: unknown) {
  return error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : "UNAVAILABLE";
}

async function prepare() {
  const database = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(database.hostname) ||
    database.port !== "5433" ||
    database.pathname !== "/townhawll"
  )
    throw new PreparationError(
      "WRONG_DATABASE",
      "Preparation requires the local townhawll database on port 5433.",
    );

  const token = process.env.TOWNHAWLL_CATALOGUE_SESSION_TOKEN;
  if (!token)
    throw new PreparationError(
      "AUTH_REQUIRED",
      "Supply your active local staff session through TOWNHAWLL_CATALOGUE_SESSION_TOKEN.",
    );
  const requireStaff = async () => {
    const access = await getStaffAccessBySessionToken(token);
    if (access.status !== "authorized")
      throw new PreparationError(
        "AUTH_REQUIRED",
        "An active staff session is required.",
      );
    return access.staff;
  };
  await requireStaff();
  // The local Worker dispatches durable intents. This CLI never reaches a hosted queue.
  delete process.env.CLOUDFLARE_QUEUES_API_TOKEN;
  delete process.env.AI_ENRICHMENT_QUEUE_ID;

  const editorial = createEditorialService({ requireStaff });
  const enrichment = createEditorialEnrichmentService({ requireStaff });
  const diagnostics = new Map<
    string,
    { unavailable: string[]; warnings: string[]; errors: string[] }
  >();
  const discovery = createCatalogueDiscoveryService({
    requireStaff,
    secret: () => loadAuthEnvironment().AUTH_SECRET,
    findWorkingDraft: (_staff, identity, requestId) =>
      editorial.active(identity, requestId),
    async persistCandidate(_staff, handoff, requestId) {
      const { draft, reused } = await editorial.create(handoff, requestId);
      const paths = (issues: typeof handoff.validation.errors) =>
        issues.map(({ code, path }) => `${code} ${path}`);
      diagnostics.set(draft.id, {
        unavailable: handoff.validation.missing,
        warnings: paths(handoff.validation.warnings),
        errors: paths(handoff.validation.errors),
      });
      return { id: draft.id, reused };
    },
  });

  let lastGeneration = 0;
  for (const entry of selected) {
    const requestId = randomUUID();
    try {
      const search = await discovery.search(
        entry.providerId
          ? { mode: "id", type: entry.type, id: entry.providerId }
          : { mode: "query", type: entry.type, query: entry.title, page: 1 },
        requestId,
      );
      const matches = search.results.filter(
        ({ summary }) =>
          originalReleaseYear(summary.releaseDate) === entry.year &&
          [summary.title, summary.originalTitle].some(
            (title) =>
              title &&
              normalizeTitleSlugName(title) ===
                normalizeTitleSlugName(entry.title),
          ),
      );
      const match = matches.length === 1 ? matches[0] : undefined;
      if (!match) {
        output({
          title: entry.title,
          state: search.results.length
            ? "IDENTITY_REVIEW"
            : "PROVIDER_NOT_FOUND",
          matches: matches.length,
        });
        continue;
      }
      const preview = await discovery.check(match.source, requestId);
      if (preview.duplicates.exact.length) {
        output({
          title: entry.title,
          state: "EXISTING_CANONICAL",
          count: preview.duplicates.exact.length,
        });
        continue;
      }
      if (preview.duplicates.possible.length || preview.duplicates.truncated) {
        output({
          title: entry.title,
          state: "DUPLICATE_REVIEW",
          possible: preview.duplicates.possible.length,
          truncated: preview.duplicates.truncated,
        });
        continue;
      }
      let draftId = preview.workingDraft?.id;
      let reused = Boolean(draftId);
      if (!draftId) {
        await wait(Math.max(0, lastGeneration + 12_500 - Date.now()));
        lastGeneration = Date.now();
        const result = await discovery.generate(match.source, requestId);
        if (result.status !== "draft") {
          output({ title: entry.title, state: "GENERATION_BLOCKED" });
          continue;
        }
        draftId = result.draftId;
        reused = result.reused;
      }
      const { draft, applied } = await editorial.prepareProviderSelections(
        draftId,
        requestId,
      );
      const ai = await Promise.all(
        (["OVERVIEW_GENRES", "KEYWORDS"] as const).map(async (task) => {
          try {
            const current = await enrichment.execute(
              { action: "status", draftId, task },
              requestId,
            );
            if (
              current.state &&
              !current.state.stale &&
              !(values["retry-failed-ai"] && current.state.status === "FAILED")
            )
              return {
                task,
                status: current.state.status,
                ...(current.state.status === "FAILED" && {
                  failureCode: current.state.error,
                }),
              };
            const result = await enrichment.execute(
              {
                action: "generate",
                draftId,
                revision: draft.revision,
                task,
                idempotencyKey: randomUUID(),
              },
              requestId,
            );
            return { task, status: result.state?.status ?? "NOT_QUEUED" };
          } catch (error) {
            return { task, error: errorCode(error) };
          }
        }),
      );
      if (ai.some((result) => "error" in result)) process.exitCode = 1;
      const { edits } = draft.document;
      const franchises = edits.changes.franchises;
      const warnings =
        diagnostics.get(draftId)?.warnings ??
        draft.document.generationWarnings.map(
          ({ code, path }) => `${code} ${path}`,
        );
      output({
        title: entry.title,
        providerId: match.summary.identity.id,
        state: "EDITORIAL_REVIEW",
        draftId,
        draftStatus: draft.status,
        reused,
        providerSelectionsApplied: applied,
        selected: {
          genres: edits.canonicalTaxonomy?.genreIds.length ?? 0,
          categories: edits.canonicalTaxonomy?.keywordIds.length ?? 0,
          providerFranchises:
            franchises?.state === "known" ? franchises.value.length : 0,
          artwork: edits.selectedMedia.length,
        },
        providerDiagnostics: {
          ...diagnostics.get(draftId),
          warnings: warnings.filter(
            (warning) =>
              !(
                warning.startsWith("MISSING_POSTER ") &&
                edits.selectedMedia.some(({ purpose }) => purpose === "POSTER")
              ) &&
              !(
                warning.startsWith("MISSING_HERO ") &&
                edits.selectedMedia.some(
                  ({ purpose }) => purpose === "HERO_ART",
                )
              ),
          ),
        },
        ai,
      });
    } catch (error) {
      const code = errorCode(error);
      process.exitCode = 1;
      output({
        title: entry.title,
        state: code === "PROVIDER_UNAVAILABLE" ? code : "INGESTION_FAILED",
        code,
      });
      if (["AUTH_REQUIRED", "FORBIDDEN", "RATE_LIMITED"].includes(code)) {
        break;
      }
    }
  }
}

try {
  if (values.prepare) await prepare();
  else for (const entry of selected) output(entry);
} catch (error) {
  console.error(
    error instanceof PreparationError
      ? error.message
      : `Catalogue preparation failed (${errorCode(error)}).`,
  );
  process.exit(1);
}
// Database and Redis clients are shared singletons. All requested work is durable here.
process.stdout.write("", () => process.exit(process.exitCode ?? 0));
