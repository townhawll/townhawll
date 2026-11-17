import { createTaxonomyService } from "@townhawll/content/taxonomy-server";
import { TaxonomyError } from "@townhawll/content/taxonomy-contracts";
import { getCurrentStaffState } from "./current-staff";
export const taxonomyManagement = createTaxonomyService({
  async requireStaff() {
    const state = await getCurrentStaffState();
    if (state.status === "unauthenticated")
      throw new TaxonomyError("AUTH_REQUIRED");
    if (state.status !== "authorized") throw new TaxonomyError("FORBIDDEN");
    return state.staff;
  },
});
