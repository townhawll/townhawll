import { createCatalogueDiscoveryService } from "@townhawll/content/discovery";
import { CatalogueDiscoveryError } from "@townhawll/content/discovery-contracts";
import { loadAuthEnvironment } from "@townhawll/config/server-env";
import { getCurrentStaffState } from "./current-staff";

export const catalogueDiscovery = createCatalogueDiscoveryService({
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
