import type { MediaDispatchScheduler } from "./media-dispatch.ts";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { z } from "zod";
import { catalogueLookup } from "./catalogue-edit-contracts.ts";
import {
  executeCatalogueMediaAction,
  type catalogueMediaMutation,
} from "./catalogue-editor-media.ts";
import {
  mutateCatalogueTitle,
  readCatalogueEditor,
  searchCatalogueEntities,
} from "./catalogue-editor.ts";
import {
  countCatalogueTitlesByStatus,
  listCatalogueTitles,
} from "./catalogue-library.ts";

const database = async () => (await import("@townhawll/db")).db;

export const catalogueAdmin = {
  async counts(staff: StaffContext) {
    return countCatalogueTitlesByStatus(await database(), staff);
  },
  async list(
    staff: StaffContext,
    filters: Parameters<typeof listCatalogueTitles>[2],
  ) {
    return listCatalogueTitles(await database(), staff, filters);
  },
  async read(staff: StaffContext, id: string) {
    return readCatalogueEditor(await database(), staff, id);
  },
  async search(
    staff: StaffContext,
    id: string,
    query: z.infer<typeof catalogueLookup>,
  ) {
    return searchCatalogueEntities(
      await database(),
      staff,
      id,
      query.kind,
      query.q,
    );
  },
  async mutate(
    staff: StaffContext,
    id: string,
    input: unknown,
    requestId: string,
  ) {
    return mutateCatalogueTitle(await database(), staff, id, input, requestId);
  },
  async media(
    staff: StaffContext,
    id: string,
    input: z.infer<typeof catalogueMediaMutation>,
    requestId: string,
    scheduleDispatch?: MediaDispatchScheduler,
  ) {
    return executeCatalogueMediaAction(
      await database(),
      staff,
      id,
      input,
      requestId,
      scheduleDispatch,
    );
  },
};
