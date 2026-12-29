import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import { normalizeName } from "@townhawll/integrations/normalization";
import type { z } from "zod";
import { catalogueArtworkUrl } from "./catalogue-library.ts";
import {
  personAliases,
  personNameKey,
  resolveCataloguePersonRecord,
} from "./canonical-person.ts";
import { cataloguePeopleProvider } from "./discovery-providers.ts";
import { databaseErrorCode } from "./errors.ts";
import type { MediaDispatchScheduler } from "./media-dispatch.ts";
import type {
  peopleDiscoveryQuery,
  peopleListQuery,
  personDetailQuery,
  PeopleCreateRequest,
  PersonMutationRequest,
} from "./people-contracts.ts";
import { PeopleAdminError } from "./people-errors.ts";
import { executePersonPortrait, readPersonPortrait } from "./people-media.ts";

export { PeopleAdminError } from "./people-errors.ts";

const publicPortrait = {
  purpose: "PERSON_IMAGE",
  visibility: "PUBLIC",
  currentVersionId: { not: null },
} satisfies Prisma.MediaAssetWhereInput;
const summarySelect = {
  id: true,
  name: true,
  archivedAt: true,
  updatedAt: true,
  aliases: { select: { name: true }, orderBy: { normalizedKey: "asc" } },
  mappings: {
    select: { provider: true, providerPersonId: true },
    orderBy: [{ provider: "asc" }, { providerPersonId: "asc" }],
  },
  _count: { select: { credits: true, media: true } },
} satisfies Prisma.PersonSelect;
const portraitSelect = {
  where: publicPortrait,
  select: {
    currentVersion: {
      select: {
        variants: { where: { type: "OPTIMIZED" }, select: { objectKey: true } },
      },
    },
  },
  take: 1,
} satisfies Prisma.Person$mediaArgs;

function saved(row: { id: string; updatedAt: Date }) {
  return { id: row.id, revision: row.updatedAt.toISOString() };
}
export type PersonSaved = ReturnType<typeof saved>;
export type PersonDeleted = { id: string; deleted: true };

function summary(
  row: Prisma.PersonGetPayload<{ select: typeof summarySelect }>,
) {
  return {
    ...saved(row),
    name: row.name,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    aliases: row.aliases.map(({ name }) => name),
    mappings: row.mappings,
    creditCount: row._count.credits,
    canDeletePermanently:
      !!row.archivedAt &&
      !row._count.credits &&
      !row._count.media &&
      !row.mappings.length,
  };
}

const literalContains = (text: string) => text.replaceAll(/[\\%_]/g, "\\$&");

export async function listPeople(
  db: PrismaClient,
  staff: StaffContext,
  query: z.infer<typeof peopleListQuery>,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_READ);
  const where: Prisma.PersonWhereInput = {
    ...(query.status !== "all" && {
      archivedAt: query.status === "archived" ? { not: null } : null,
    }),
    ...(query.provider && {
      mappings:
        query.provider === "unmapped"
          ? { none: {} }
          : { some: { provider: query.provider } },
    }),
    ...(query.creditType && { credits: { some: { type: query.creditType } } }),
    ...(query.portrait && {
      media:
        query.portrait === "present"
          ? { some: publicPortrait }
          : { none: publicPortrait },
    }),
    ...(query.q && {
      OR: [
        { name: { contains: literalContains(query.q), mode: "insensitive" } },
        {
          aliases: {
            some: {
              normalizedKey: {
                contains: literalContains(personNameKey(query.q)),
              },
            },
          },
        },
      ],
    }),
  };
  const [rows, total] = await db.$transaction(
    [
      db.person.findMany({
        where,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        orderBy: [
          query.sort === "updated"
            ? { updatedAt: "desc" }
            : { name: query.sort === "name-desc" ? "desc" : "asc" },
          { id: "asc" },
        ],
        select: { ...summarySelect, media: portraitSelect },
      }),
      db.person.count({ where }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  return {
    items: rows.map((row) => ({
      ...summary(row),
      portraitUrl: catalogueArtworkUrl(
        row.media[0]?.currentVersion?.variants[0]?.objectKey,
      ),
    })),
    page: query.page,
    pageSize: query.pageSize,
    total,
  };
}
export type PeopleList = Awaited<ReturnType<typeof listPeople>>;

function missingPerson() {
  return new PeopleAdminError("NOT_FOUND", "This person is unavailable.");
}

export async function readPerson(
  db: PrismaClient,
  staff: StaffContext,
  id: string,
  query: z.infer<typeof personDetailQuery>,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_READ);
  return db.$transaction(
    async (tx) => {
      const row = await tx.person.findUnique({
        where: { id },
        select: {
          ...summarySelect,
          biography: true,
          birthday: true,
          deathday: true,
          placeOfBirth: true,
          credits: {
            orderBy: [
              { title: { title: "asc" } },
              { type: "asc" },
              { id: "asc" },
            ],
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            select: {
              id: true,
              type: true,
              characterName: true,
              job: true,
              department: true,
              displayOrder: true,
              featuredOrder: true,
              title: {
                select: {
                  id: true,
                  title: true,
                  slug: true,
                  type: true,
                  publicationStatus: true,
                  deletedAt: true,
                },
              },
            },
          },
        },
      });
      if (!row) throw missingPerson();
      return {
        ...summary(row),
        biography: row.biography,
        birthday: calendarDay(row.birthday),
        deathday: calendarDay(row.deathday),
        placeOfBirth: row.placeOfBirth,
        credits: {
          items: row.credits.map(({ title, ...credit }) => ({
            ...credit,
            title: {
              ...title,
              deletedAt: title.deletedAt?.toISOString() ?? null,
            },
          })),
          page: query.page,
          pageSize: query.pageSize,
          total: row._count.credits,
        },
        portrait: await readPersonPortrait(tx, id),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
export type PersonDetails = Awaited<ReturnType<typeof readPerson>>;

const calendarDay = (date: Date | null) =>
  date?.toISOString().slice(0, 10) ?? null;
const dateValue = (date: string | null) =>
  date === null ? null : new Date(date + "T00:00:00Z");

function checkChronology(
  birthday: string | null | undefined,
  deathday: string | null | undefined,
) {
  if (birthday && deathday && deathday < birthday)
    throw new PeopleAdminError(
      "INVALID_INPUT",
      "Death date must be on or after birth date.",
    );
}

export async function discoverPeople(
  db: PrismaClient,
  staff: StaffContext,
  query: z.infer<typeof peopleDiscoveryQuery>,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_CREATE);
  const result = await cataloguePeopleProvider
    .search(query.q, query.page)
    .catch(() => {
      throw new PeopleAdminError(
        "PROVIDER_UNAVAILABLE",
        "TMDB person search is unavailable. Try again.",
      );
    });
  const ids = result.people.map(({ identity }) => identity.id);
  const mappings = ids.length
    ? await db.personProviderMapping.findMany({
        where: { provider: "TMDB", providerPersonId: { in: ids } },
        select: { providerPersonId: true, personId: true },
      })
    : [];
  const byProvider = new Map(
    mappings.map(({ providerPersonId, personId }) => [
      providerPersonId,
      personId,
    ]),
  );
  return {
    items: result.people.map((person) => ({
      provider: "TMDB" as const,
      providerPersonId: person.identity.id,
      name: person.name,
      portraitUrl:
        person.media.state === "known" && person.media.value[0]
          ? providerPreviewImageUrl(person.media.value[0])
          : null,
      personId: byProvider.get(person.identity.id) ?? null,
    })),
    page: query.page,
    nextPage: result.nextPage,
  };
}
export type PeopleDiscovery = Awaited<ReturnType<typeof discoverPeople>>;

function duplicatePerson(id: string) {
  return new PeopleAdminError(
    "PROVIDER_IDENTITY_CONFLICT",
    "This TMDB identity already belongs to a catalogue person.",
    id,
  );
}

function auditPerson(
  db: Prisma.TransactionClient,
  staff: StaffContext,
  id: string,
  requestId: string,
  action: string,
  options?: {
    reason?: string;
    changes?: string[];
  },
) {
  return appendAuditEvent(db, {
    actorId: staff.userId,
    actorRoles: [...staff.roles],
    targetType: "person",
    targetId: id,
    requestId,
    action: `catalogue.person.${action}`,
    result: "SUCCESS",
    ...(options?.reason && { reason: options.reason }),
    changes: options?.changes ? { catalogueFields: options.changes } : {},
  });
}

export async function createPerson(
  db: PrismaClient,
  staff: StaffContext,
  input: PeopleCreateRequest,
  requestId: string,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_CREATE);
  if (input.action === "create") {
    const {
      name,
      aliases = [],
      biography,
      birthday,
      deathday,
      placeOfBirth,
    } = input.person;
    checkChronology(birthday, deathday);
    return db.$transaction(async (tx) => {
      const row = await tx.person.create({
        data: {
          name: normalizeName(name),
          aliases: { create: personAliases(name, aliases) },
          ...(biography !== undefined && { biography }),
          ...(birthday !== undefined && { birthday: dateValue(birthday) }),
          ...(deathday !== undefined && { deathday: dateValue(deathday) }),
          ...(placeOfBirth !== undefined && { placeOfBirth }),
        },
        select: { id: true, updatedAt: true },
      });
      await auditPerson(tx, staff, row.id, requestId, "created");
      return saved(row);
    });
  }

  const where = {
    provider_providerPersonId: {
      provider: input.provider,
      providerPersonId: input.providerPersonId,
    },
  };
  const owned = () =>
    db.personProviderMapping.findUnique({ where, select: { personId: true } });
  const existing = await owned();
  if (existing) throw duplicatePerson(existing.personId);
  const person = await cataloguePeopleProvider
    .read(input.providerPersonId)
    .catch((error: unknown) => {
      if (error instanceof Error && "status" in error && error.status === 404)
        throw missingPerson();
      throw new PeopleAdminError(
        "PROVIDER_UNAVAILABLE",
        "TMDB person details are unavailable. Try again.",
      );
    });
  if (
    person.identity.provider !== input.provider ||
    person.identity.entity !== "person" ||
    person.identity.id !== input.providerPersonId
  )
    throw new PeopleAdminError(
      "PROVIDER_UNAVAILABLE",
      "TMDB returned a different identity.",
    );
  checkChronology(
    person.birthday.state === "known" ? person.birthday.value : null,
    person.deathday.state === "known" ? person.deathday.value : null,
  );
  try {
    return await db.$transaction(async (tx) => {
      const row = await resolveCataloguePersonRecord(tx, person);
      if (!row.created) throw duplicatePerson(row.id);
      await auditPerson(tx, staff, row.id, requestId, "imported");
      return saved(
        await tx.person.findUniqueOrThrow({
          where: { id: row.id },
          select: { id: true, updatedAt: true },
        }),
      );
    });
  } catch (error) {
    if (databaseErrorCode(error) === "P2002") {
      const winner = await owned();
      if (winner) throw duplicatePerson(winner.personId);
    }
    throw error;
  }
}

type MetadataMutation = Extract<
  PersonMutationRequest,
  { action: "update" | "archive" | "restore" | "delete" }
>;

async function updatePersonMetadata(
  tx: Prisma.TransactionClient,
  staff: StaffContext,
  id: string,
  input: MetadataMutation,
  requestId: string,
): Promise<PersonSaved | PersonDeleted> {
  await tx.$queryRaw`SELECT id FROM people WHERE id = ${id} FOR UPDATE`;
  const current = await tx.person.findUnique({
    where: { id },
    select: {
      name: true,
      birthday: true,
      deathday: true,
      archivedAt: true,
      updatedAt: true,
      aliases: { select: { name: true } },
      _count: { select: { credits: true, mappings: true, media: true } },
    },
  });
  if (!current) throw missingPerson();
  if (current.updatedAt.toISOString() !== input.revision)
    throw new PeopleAdminError(
      "CONFLICT",
      "This person changed. Reload the record before continuing.",
    );
  const updatedAt = new Date(
    Math.max(Date.now(), current.updatedAt.getTime() + 1),
  );
  if (input.action === "update") {
    if (current.archivedAt)
      throw new PeopleAdminError(
        "CONFLICT",
        "Restore this person before editing.",
      );
    const { name, aliases, ...metadata } = input.changes;
    const nextName = name === undefined ? current.name : normalizeName(name);
    checkChronology(
      metadata.birthday === undefined
        ? calendarDay(current.birthday)
        : metadata.birthday,
      metadata.deathday === undefined
        ? calendarDay(current.deathday)
        : metadata.deathday,
    );
    const { birthday, deathday, biography, placeOfBirth } = metadata;
    const data: Prisma.PersonUpdateInput = {
      name: nextName,
      updatedAt,
      ...(biography !== undefined && { biography }),
      ...(placeOfBirth !== undefined && { placeOfBirth }),
      ...(birthday !== undefined && { birthday: dateValue(birthday) }),
      ...(deathday !== undefined && { deathday: dateValue(deathday) }),
    };
    if (aliases !== undefined || nextName !== current.name) {
      await tx.personAlias.deleteMany({ where: { personId: id } });
      data.aliases = {
        create: personAliases(
          nextName,
          aliases ?? current.aliases.map((alias) => alias.name),
        ),
      };
    }
    const row = await tx.person.update({
      where: { id },
      data,
      select: { id: true, updatedAt: true },
    });
    await auditPerson(tx, staff, id, requestId, "updated", {
      changes: Object.keys(input.changes),
    });
    return saved(row);
  }

  if (input.action === "delete") {
    if (!current.archivedAt)
      throw new PeopleAdminError(
        "CONFLICT",
        "Archive this person before deleting.",
      );
    if (
      current._count.credits ||
      current._count.mappings ||
      current._count.media
    )
      throw new PeopleAdminError(
        "DEPENDENCIES",
        "This person still has credits, provider mappings or artwork and cannot be deleted.",
      );
    await tx.person.delete({ where: { id } });
    await auditPerson(tx, staff, id, requestId, "deleted", {
      reason: input.reason,
    });
    return { id, deleted: true };
  }
  const archive = input.action === "archive";
  if (archive === !!current.archivedAt)
    return saved({ id, updatedAt: current.updatedAt });
  const row = await tx.person.update({
    where: { id },
    data: { archivedAt: archive ? updatedAt : null, updatedAt },
    select: { id: true, updatedAt: true },
  });
  await auditPerson(
    tx,
    staff,
    id,
    requestId,
    archive ? "archived" : "restored",
    { reason: input.reason },
  );
  return saved(row);
}

export async function mutatePerson(
  db: PrismaClient,
  staff: StaffContext,
  id: string,
  input: PersonMutationRequest,
  requestId: string,
  dispatch?: MediaDispatchScheduler,
) {
  switch (input.action) {
    case "update":
      requirePermission(staff.roles, PERMISSION.CONTENT_UPDATE);
      requirePermission(staff.roles, PERMISSION.CONTENT_OVERRIDE);
      break;
    case "archive":
    case "restore":
    case "delete":
      requirePermission(staff.roles, PERMISSION.CONTENT_DELETE);
      break;
    default:
      return executePersonPortrait(db, staff, id, input, requestId, dispatch);
  }
  try {
    return await db.$transaction((tx) =>
      updatePersonMetadata(tx, staff, id, input, requestId),
    );
  } catch (error) {
    if (input.action === "delete" && databaseErrorCode(error) === "P2003")
      throw new PeopleAdminError(
        "DEPENDENCIES",
        "This person acquired a dependent record and cannot be deleted.",
      );
    throw error;
  }
}

const database = async () => (await import("@townhawll/db")).db;

export const peopleAdmin = {
  async list(staff: StaffContext, query: z.infer<typeof peopleListQuery>) {
    return listPeople(await database(), staff, query);
  },
  async read(
    staff: StaffContext,
    id: string,
    query: z.infer<typeof personDetailQuery>,
  ) {
    return readPerson(await database(), staff, id, query);
  },
  async discover(
    staff: StaffContext,
    query: z.infer<typeof peopleDiscoveryQuery>,
  ) {
    return discoverPeople(await database(), staff, query);
  },
  async create(
    staff: StaffContext,
    input: PeopleCreateRequest,
    requestId: string,
  ) {
    return createPerson(await database(), staff, input, requestId);
  },
  async mutate(
    staff: StaffContext,
    id: string,
    input: PersonMutationRequest,
    requestId: string,
    dispatch?: MediaDispatchScheduler,
  ) {
    return mutatePerson(
      await database(),
      staff,
      id,
      input,
      requestId,
      dispatch,
    );
  },
};
