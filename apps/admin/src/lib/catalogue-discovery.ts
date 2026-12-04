import { createCatalogueDiscoveryService } from "@townhawll/content/discovery";
import { CatalogueDiscoveryError } from "@townhawll/content/discovery-contracts";
import { loadAuthEnvironment } from "@townhawll/config/server-env";
import { getCurrentStaffState } from "./current-staff";
import { editorialDrafts } from "./editorial-drafts";
import { editorialEnrichment } from "./ai-enrichment";
import { createLogger } from "@townhawll/observability/logger";

export const catalogueDiscovery = createCatalogueDiscoveryService({
  findWorkingDraft: (_staff, identity, requestId) =>
    editorialDrafts.active(identity, requestId),
  persistCandidate: async (_staff, handoff, requestId) => {
    const { draft, reused } = await editorialDrafts.create(handoff, requestId);
    if (!reused) {
      const tasks = ["OVERVIEW_GENRES", "KEYWORDS"] as const;
      const results = await Promise.allSettled(
        tasks.map((task) =>
          editorialEnrichment.execute(
            {
              action: "generate",
              task,
              draftId: draft.id,
              revision: draft.revision,
              idempotencyKey: crypto.randomUUID(),
            },
            requestId,
          ),
        ),
      );
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          // Optional enrichment cannot roll back the already saved working draft.
          createLogger("admin.discovery").warn(
            {
              event: "ai.editorial.deferred",
              draftId: draft.id,
              task: tasks[index],
              requestId,
            },
            "The editor can request enrichment later.",
          );
        }
      });
    }
    return { id: draft.id, reused };
  },
  async requireStaff() {
    const state = await getCurrentStaffState();
    if (state.status === "unauthenticated")
      throw new CatalogueDiscoveryError("AUTH_REQUIRED");
    if (state.status !== "authorized")
      throw new CatalogueDiscoveryError("FORBIDDEN");
    return state.staff;
  },
  secret: () => loadAuthEnvironment().AUTH_SECRET,
});
