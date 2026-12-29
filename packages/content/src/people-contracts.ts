import { calendarDateSchema } from "@townhawll/integrations/contracts";
import { z } from "zod";
import type { EditorialArtworkHistory } from "./editorial/media.ts";
import type { PersonDeleted, PersonSaved } from "./people-admin.ts";
import type {
  PersonPortrait,
  PersonPortraitDiscovery,
} from "./people-media.ts";
import {
  catalogueRevision,
  catalogueTitleId,
} from "./catalogue-edit-contracts.ts";

const name = z.string().trim().min(1).max(300);
const page = z.coerce.number().int().min(1).max(100_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(25);
export const personIdSchema = catalogueTitleId;
export const peopleListQuery = z.strictObject({
  q: z.string().trim().max(120).optional(),
  status: z.enum(["active", "archived", "all"]).default("active"),
  provider: z.enum(["TMDB", "unmapped"]).optional(),
  creditType: z.enum(["CAST", "CREW", "CREATOR"]).optional(),
  portrait: z.enum(["present", "missing"]).optional(),
  sort: z.enum(["name", "name-desc", "updated"]).default("name"),
  page,
  pageSize,
});
export const personDetailQuery = z.strictObject({ page, pageSize });
export const peopleDiscoveryQuery = z.strictObject({
  q: z.string().trim().min(2).max(120),
  page: z.coerce.number().int().min(1).max(500).default(1),
});

const fields = z.strictObject({
  name,
  aliases: z.array(name).max(100).optional(),
  biography: z.string().trim().min(1).max(20_000).nullable().optional(),
  birthday: calendarDateSchema.nullable().optional(),
  deathday: calendarDateSchema.nullable().optional(),
  placeOfBirth: name.nullable().optional(),
});
const lifecycle = {
  revision: catalogueRevision,
  confirmed: z.literal(true),
  reason: z.string().trim().min(5).max(500),
};
const portraitSelection = {
  assetId: catalogueTitleId.nullable(),
  revision: z.int().nonnegative().nullable(),
  selectionId: catalogueTitleId.nullable(),
};

export const peopleCreateRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), person: fields }),
  z.strictObject({
    action: z.literal("import"),
    provider: z.literal("TMDB"),
    providerPersonId: z
      .string()
      .regex(/^[1-9]\d{0,9}$/)
      .refine((id) => Number(id) <= 2_147_483_647),
  }),
]);

export const personMutationRequest = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("update"),
    revision: catalogueRevision,
    changes: fields
      .partial()
      .refine((changes) => Object.keys(changes).length > 0),
  }),
  z.strictObject({ action: z.literal("archive"), ...lifecycle }),
  z.strictObject({ action: z.literal("restore"), ...lifecycle }),
  z.strictObject({ action: z.literal("delete"), ...lifecycle }),
  z.strictObject({ action: z.literal("discoverPortraits") }),
  z.strictObject({ action: z.literal("portraitStatus") }),
  z.strictObject({
    action: z.literal("selectPortrait"),
    ...portraitSelection,
    key: z.string().min(1).max(4096),
  }),
  z.strictObject({
    action: z.literal("manualPortrait"),
    ...portraitSelection,
    url: z.url().max(4096),
  }),
  z.strictObject({
    action: z.literal("retryPortrait"),
    operationId: z.uuid({ version: "v4" }),
  }),
  z.strictObject({ action: z.literal("portraitHistory") }),
  z.strictObject({
    action: z.literal("rollbackPortrait"),
    versionId: catalogueTitleId,
    currentVersionId: catalogueTitleId,
    revision: z.int().nonnegative(),
    confirmed: z.literal(true),
  }),
]);

export type PeopleCreateRequest = z.infer<typeof peopleCreateRequest>;
export type PersonMutationRequest = z.infer<typeof personMutationRequest>;
export type PersonWriteInput = z.infer<typeof fields>;
export type PersonMutationResult<
  Action extends PersonMutationRequest["action"],
> = {
  update: PersonSaved;
  archive: PersonSaved;
  restore: PersonSaved;
  delete: PersonDeleted;
  discoverPortraits: PersonPortraitDiscovery;
  portraitHistory: EditorialArtworkHistory;
  portraitStatus: PersonPortrait;
  selectPortrait: PersonPortrait;
  manualPortrait: PersonPortrait;
  retryPortrait: PersonPortrait;
  rollbackPortrait: PersonPortrait;
}[Action];
export type PeopleApiResponse<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: string;
      error: string;
      personId?: string;
    };
export type {
  PeopleList,
  PeopleDiscovery,
  PersonDetails,
  PersonSaved,
  PersonDeleted,
} from "./people-admin.ts";
export type {
  PersonPortrait,
  PersonPortraitDiscovery,
} from "./people-media.ts";
