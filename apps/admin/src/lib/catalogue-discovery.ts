import { createCatalogueDiscoveryService } from "@townhawll/content/discovery";
import { CatalogueDiscoveryError } from "@townhawll/content/discovery-contracts";
import { loadAuthEnvironment } from "@townhawll/config/server-env";
import { getCurrentStaffState } from "./current-staff";
import { editorialDrafts } from "./editorial-drafts";

export const catalogueDiscovery = createCatalogueDiscoveryService({
  findWorkingDraft: (_staff, identity, requestId) =>
    editorialDrafts.active(identity, requestId),
  persistCandidate: async (_staff, handoff, requestId) => {
    const { draft, reused } = await editorialDrafts.create(handoff, requestId);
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
