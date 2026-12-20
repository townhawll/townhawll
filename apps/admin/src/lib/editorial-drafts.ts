import { after } from "next/server";
import { createEditorialService } from "@townhawll/content/editorial-server";
import { EditorialDraftError } from "@townhawll/content/editorial-contracts";
import { getCurrentStaffState } from "./current-staff";

export const editorialDrafts = createEditorialService({
  scheduleMediaDispatch: after,
  async requireStaff() {
    const state = await getCurrentStaffState();
    if (state.status === "unauthenticated")
      throw new EditorialDraftError("AUTH_REQUIRED");
    if (state.status !== "authorized")
      throw new EditorialDraftError("FORBIDDEN");
    return state.staff;
  },
});
