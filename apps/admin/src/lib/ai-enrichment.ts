import "server-only";
import { createEnrichmentService } from "@townhawll/ai/server";
import { createEditorialEnrichmentService } from "@townhawll/ai/editorial-server";
import { EnrichmentError } from "@townhawll/ai";
import { getCurrentStaffState } from "./current-staff";

// Feature actions supply trusted, versioned task definitions. Every request is
// authorized; publication happens only after its durable intent commits.
export const aiEnrichment = createEnrichmentService({
  async requireStaff() {
    const state = await getCurrentStaffState();
    if (state.status !== "authorized") throw new EnrichmentError("FORBIDDEN");
    return state.staff;
  },
});
export const editorialEnrichment = createEditorialEnrichmentService({
  async requireStaff() {
    const state = await getCurrentStaffState();
    if (state.status !== "authorized") throw new EnrichmentError("FORBIDDEN");
    return state.staff;
  },
});
