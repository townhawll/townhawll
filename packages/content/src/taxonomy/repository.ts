import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@townhawll/db";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { hasPermission, PERMISSION } from "@townhawll/auth/permissions";
import { appendAuditEvent } from "@townhawll/audit/server";
import { auditChangesSchema, type AuditEventInput } from "@townhawll/audit";
import { editorialDocumentSchema } from "../editorial/contracts.ts";
import {
  canonicalTaxonomySchema,
  emptyTaxonomySelection,
  taxonomySearchKey,
  taxonomySelectionIssues,
  isExcludedKeyword,
  type TaxonomySnapshot,
  type TaxonomyTerm,
  type CanonicalTaxonomySelection,
  type KeywordGroup,
} from "./index.ts";
import {
  taxonomyMutationSchema,
  taxonomyFieldsSchema,
  TaxonomyError,
  type TaxonomyKind,
} from "./contracts.ts";
import { z } from "zod";
type Tx = Prisma.TransactionClient;
type Database = typeof import("@townhawll/db").db;
type Fields = z.infer<typeof taxonomyFieldsSchema>;
type Mutation = z.infer<typeof taxonomyMutationSchema>;
export async function lockTaxonomy(tx: Tx) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('townhawll:taxonomy-mutation',0))::text`;
}
export async function readTaxonomy(tx: Tx): Promise<TaxonomySnapshot> {
  const [genres, keywords] = await Promise.all([
    tx.genre.findMany({ where: { stableId: { not: null } }, take: 10001 }),
    tx.keyword.findMany({
      where: { stableId: { not: null }, type: "KEYWORD" },
      take: 10001,
    }),
  ]);
  if (genres.length > 10000 || keywords.length > 10000)
    throw new TaxonomyError("UNAVAILABLE");
  const map = (
    r: (typeof genres)[number],
    group: KeywordGroup | null,
  ): TaxonomyTerm => ({
    id: r.stableId!,
    databaseId: r.id,
    slug: r.slug,
    name: r.name,
    definition: r.definition,
    group,
    aliases: r.aliases,
    mediaTypes: r.mediaTypes,
    status: r.status,
    revision: r.revision,
    mergedIntoId: r.mergedIntoId,
    condition: r.requiresAnimeEvidence ? "ADMIN_ANIME_AND_SOURCE" : null,
  });
  const terms = [
    ...genres.map((r) => map(r, null)),
    ...keywords.map((r) => map(r, r.group)),
  ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return Object.freeze({
    version: createHash("sha256").update(JSON.stringify(terms)).digest("hex"),
    terms: Object.freeze(
      terms.map((term) =>
        Object.freeze({
          ...term,
          aliases: Object.freeze([...term.aliases]),
          mediaTypes: Object.freeze([...term.mediaTypes]),
        }),
      ),
    ),
  });
}
export function checkDraftTaxonomy(
  selection: CanonicalTaxonomySelection,
  previous: CanonicalTaxonomySelection,
  type: "MOVIE" | "SERIES" | "GAME",
  snapshot: TaxonomySnapshot,
) {
  for (const [field, ids] of [
    ["genreIds", selection.genreIds],
    ["keywordIds", selection.keywordIds],
  ] as const)
    for (const id of ids) {
      const term = snapshot.terms.find((t) => t.id === id);
      if (previous[field].some((old) => old === id)) continue; // Historical invalid references remain editable/removable.
      if (
        !term ||
        term.status !== "ACTIVE" ||
        !term.mediaTypes.includes(type) ||
        isExcludedKeyword(id)
      )
        throw new TaxonomyError("INVALID_INPUT");
    }
}
export async function resolveCanonicalTaxonomy(
  tx: Tx,
  selection: CanonicalTaxonomySelection,
  type: "MOVIE" | "SERIES" | "GAME",
  adminConfirmedAnime = false,
) {
  await lockTaxonomy(tx);
  const parsed = canonicalTaxonomySchema.parse(selection),
    snapshot = await readTaxonomy(tx);
  if (
    taxonomySelectionIssues(parsed, type, adminConfirmedAnime, snapshot.terms)
      .length
  )
    throw new TaxonomyError("INVALID_INPUT");
  return {
    genreIds: parsed.genreIds.map(
      (id) => snapshot.terms.find((t) => t.id === id)!.databaseId,
    ),
    keywordIds: parsed.keywordIds.map(
      (id) => snapshot.terms.find((t) => t.id === id)!.databaseId,
    ),
  };
}
function permission(action: Mutation["action"]) {
  return action === "create"
    ? PERMISSION.TAXONOMY_CREATE
    : action === "update"
      ? PERMISSION.TAXONOMY_UPDATE
      : action === "merge"
        ? PERMISSION.TAXONOMY_MERGE
        : PERMISSION.TAXONOMY_RETIRE;
}
export function requireTaxonomyPermission(
  staff: StaffContext,
  action: Mutation["action"],
) {
  if (
    staff.accountStatus !== "ACTIVE" ||
    !hasPermission(staff.roles, permission(action))
  )
    throw new TaxonomyError("FORBIDDEN");
}
async function row(tx: Tx, kind: TaxonomyKind, id: string) {
  const found =
    kind === "genres"
      ? await tx.genre.findUnique({ where: { id } })
      : await tx.keyword.findUnique({ where: { id } });
  if (!found || !found.stableId) throw new TaxonomyError("NOT_FOUND");
  return found;
}
async function draftRows(tx: Tx, id: string) {
  const size = await tx.$queryRaw<
    { bytes: bigint }[]
  >`SELECT COALESCE(SUM(octet_length(data::text)),0)::bigint AS bytes FROM editorial_import_drafts WHERE status<>'DISCARDED' AND imported_title_id IS NULL AND (COALESCE(data#>'{edits,canonicalTaxonomy,genreIds}','[]'::jsonb) ? ${id} OR COALESCE(data#>'{edits,canonicalTaxonomy,keywordIds}','[]'::jsonb) ? ${id})`;
  if (size[0]!.bytes > 16n * 1024n * 1024n)
    throw new TaxonomyError("TOO_LARGE");
  return tx.$queryRaw<
    {
      id: string;
      revision: number;
      status: string;
      title_type: "MOVIE" | "SERIES" | "GAME";
      data: Prisma.JsonValue;
    }[]
  >`SELECT id,revision,status,title_type,data FROM editorial_import_drafts WHERE status<>'DISCARDED' AND imported_title_id IS NULL AND (COALESCE(data#>'{edits,canonicalTaxonomy,genreIds}','[]'::jsonb) ? ${id} OR COALESCE(data#>'{edits,canonicalTaxonomy,keywordIds}','[]'::jsonb) ? ${id}) LIMIT 101`;
}
export async function taxonomyUsage(
  tx: Tx,
  kind: TaxonomyKind,
  id: string,
  stableId: string,
) {
  const titles =
    kind === "genres"
      ? await tx.titleGenre.count({ where: { genreId: id } })
      : await tx.titleKeyword.count({ where: { keywordId: id } });
  const draftTypes = await tx.$queryRaw<
    { type: "MOVIE" | "SERIES" | "GAME"; count: number }[]
  >`SELECT title_type AS type,COUNT(*)::int AS count FROM editorial_import_drafts WHERE status<>'DISCARDED' AND imported_title_id IS NULL AND (COALESCE(data#>'{edits,canonicalTaxonomy,genreIds}','[]'::jsonb) ? ${stableId} OR COALESCE(data#>'{edits,canonicalTaxonomy,keywordIds}','[]'::jsonb) ? ${stableId}) GROUP BY title_type`;
  const titleTypes = await tx.title.groupBy({
    by: ["type"],
    where:
      kind === "genres"
        ? { genres: { some: { genreId: id } } }
        : { keywords: { some: { keywordId: id } } },
    _count: true,
  });
  return {
    titles,
    drafts: draftTypes.reduce((n, r) => n + r.count, 0),
    titleTypes: titleTypes.map((r) => ({ type: r.type, count: r._count })),
    draftTypes,
  };
}
function validateFields(kind: TaxonomyKind, stableId: string, fields: Fields) {
  if (
    (kind === "genres" && fields.group !== null) ||
    (kind === "keywords" && fields.group === null)
  )
    throw new TaxonomyError("INVALID_INPUT");
  if (
    !taxonomySearchKey(fields.name) ||
    fields.aliases.some((a) => !taxonomySearchKey(a))
  )
    throw new TaxonomyError("INVALID_INPUT");
  if (
    kind === "keywords" &&
    [fields.name, ...fields.aliases, stableId.slice(9)].some((v) =>
      ["betrayal", "class conflict"].includes(taxonomySearchKey(v)),
    )
  )
    throw new TaxonomyError("INVALID_INPUT");
  const restricted: Record<string, string[]> = {
    "keywords:miniseries": ["SERIES"],
    "keywords:sitcom": ["SERIES"],
    "keywords:mass-movie": ["MOVIE"],
    "keywords:western-frontier": ["GAME"],
    "keywords:yaoi": ["MOVIE", "SERIES"],
    "keywords:yuri": ["MOVIE", "SERIES"],
  };
  if (
    restricted[stableId] &&
    JSON.stringify([...fields.mediaTypes].sort()) !==
      JSON.stringify([...restricted[stableId]].sort())
  )
    throw new TaxonomyError("INVALID_INPUT");
}
function collision(
  snapshot: TaxonomySnapshot,
  kind: TaxonomyKind,
  fields: Fields,
  slug: string,
  ignore: string[] = [],
) {
  const keys = new Set(
    [fields.name, slug, ...fields.aliases].map(taxonomySearchKey),
  );
  if (
    snapshot.terms.some(
      (t) =>
        t.id.startsWith(kind + ":") &&
        t.status === "ACTIVE" &&
        !ignore.includes(t.databaseId) &&
        [t.name, t.slug, ...t.aliases].some((v) =>
          keys.has(taxonomySearchKey(v)),
        ),
    )
  )
    throw new TaxonomyError("CONFLICT");
}
function fieldsOf(term: TaxonomyTerm): Fields {
  return {
    name: term.name,
    definition: term.definition,
    aliases: [...term.aliases],
    mediaTypes: [...term.mediaTypes],
    group: term.group,
  };
}
function auditChanges(
  before: TaxonomyTerm | null,
  after: TaxonomyTerm,
): AuditEventInput["changes"] {
  const changes: AuditEventInput["changes"] = {
    revision: { before: before?.revision ?? null, after: after.revision },
  };
  const pairs = [
    ["taxonomyName", "name"],
    ["taxonomyDefinition", "definition"],
    ["taxonomyAliases", "aliases"],
    ["taxonomyMediaTypes", "mediaTypes"],
    ["taxonomyGroup", "group"],
    ["taxonomyStatus", "status"],
    ["taxonomyIdentity", "id"],
  ] as const;
  // Assign through a validated JSON boundary to keep each supported field's contract centralized.
  const output: Record<string, unknown> = { ...changes };
  for (const [key, field] of pairs)
    if (
      JSON.stringify(before?.[field] ?? null) !== JSON.stringify(after[field])
    )
      output[key] = { before: before?.[field] ?? null, after: after[field] };
  return auditChangesSchema.parse(output);
}
function mergeAliasPlan(
  snapshot: TaxonomySnapshot,
  kind: TaxonomyKind,
  source: TaxonomyTerm,
  destination: TaxonomyTerm,
) {
  const aliases = [
    ...new Map(
      [...destination.aliases, source.name, ...source.aliases].map((a) => [
        a.normalize("NFKC").toLowerCase().trim(),
        a,
      ]),
    ).values(),
  ].filter((a) => taxonomySearchKey(a) !== taxonomySearchKey(destination.name));
  const omittedAliases = aliases.filter((a) =>
    snapshot.terms.some(
      (t) =>
        t.status === "ACTIVE" &&
        t.databaseId !== source.databaseId &&
        t.databaseId !== destination.databaseId &&
        t.id.startsWith(kind + ":") &&
        [t.name, t.slug, ...t.aliases].some(
          (v) => taxonomySearchKey(v) === taxonomySearchKey(a),
        ),
    ),
  );
  return {
    aliases: aliases.filter((a) => !omittedAliases.includes(a)),
    omittedAliases,
  };
}
async function mergePreview(
  tx: Tx,
  kind: TaxonomyKind,
  source: TaxonomyTerm,
  destination: TaxonomyTerm,
  snapshot: TaxonomySnapshot,
) {
  if (
    source.databaseId === destination.databaseId ||
    destination.status !== "ACTIVE" ||
    source.mergedIntoId ||
    source.condition ||
    destination.condition ||
    source.mediaTypes.some((type) => !destination.mediaTypes.includes(type))
  )
    throw new TaxonomyError("INVALID_INPUT");
  const refs =
    kind === "genres"
      ? await tx.titleGenre.findMany({
          where: { genreId: source.databaseId },
          select: { titleId: true },
          orderBy: { titleId: "asc" },
          take: 1001,
        })
      : await tx.titleKeyword.findMany({
          where: { keywordId: source.databaseId },
          select: { titleId: true },
          orderBy: { titleId: "asc" },
          take: 1001,
        });
  const drafts = await draftRows(tx, source.id);
  if (refs.length > 1000 || drafts.length > 100)
    throw new TaxonomyError("TOO_LARGE");
  const duplicateAssociations = await tx.title.count({
    where:
      kind === "genres"
        ? {
            AND: [
              { genres: { some: { genreId: source.databaseId } } },
              { genres: { some: { genreId: destination.databaseId } } },
            ],
          }
        : {
            AND: [
              { keywords: { some: { keywordId: source.databaseId } } },
              { keywords: { some: { keywordId: destination.databaseId } } },
            ],
          },
  });
  const plan = mergeAliasPlan(snapshot, kind, source, destination);
  const impactVersion = createHash("sha256")
    .update(
      JSON.stringify({
        source: source.databaseId,
        sourceRevision: source.revision,
        destination: destination.databaseId,
        destinationRevision: destination.revision,
        titles: refs.map((r) => r.titleId),
        duplicateAssociations,
        drafts: drafts
          .map((d) => ({ id: d.id, revision: d.revision }))
          .sort((a, b) => (a.id < b.id ? -1 : 1)),
        ...plan,
      }),
    )
    .digest("hex");
  return {
    sourceRevision: source.revision,
    destinationRevision: destination.revision,
    sourceName: source.name,
    destinationName: destination.name,
    sourceDefinition: source.definition,
    destinationDefinition: destination.definition,
    titleAssociations: refs.length,
    duplicateAssociations,
    drafts: drafts.length,
    impactVersion,
    omittedAliases: plan.omittedAliases,
  };
}
export function createTaxonomyRepository(
  db: Database,
  writeAudit: typeof appendAuditEvent = appendAuditEvent,
) {
  async function mutate(staff: StaffContext, raw: unknown, requestId: string) {
    const parsed = taxonomyMutationSchema.safeParse(raw);
    if (!parsed.success) throw new TaxonomyError("INVALID_INPUT");
    const input = parsed.data;
    requireTaxonomyPermission(staff, input.action);
    return db.$transaction(
      async (tx) => {
        await lockTaxonomy(tx);
        if (input.action !== "create") {
          const second =
            input.action === "merge" ? input.destinationId : input.id;
          if (input.kind === "genres")
            await tx.$queryRaw`SELECT id FROM genres WHERE id IN (${input.id},${second}) ORDER BY id FOR UPDATE`;
          else
            await tx.$queryRaw`SELECT id FROM keywords WHERE id IN (${input.id},${second}) ORDER BY id FOR UPDATE`;
        }
        const snapshot = await readTaxonomy(tx);
        const before =
          input.action === "create"
            ? null
            : snapshot.terms.find(
                (t) =>
                  t.databaseId === input.id &&
                  t.id.startsWith(input.kind + ":"),
              );
        if (
          input.action !== "create" &&
          (!before || before.revision !== input.revision)
        )
          throw new TaxonomyError(before ? "CONFLICT" : "NOT_FOUND");
        let affected: { titles: number; drafts: number } | undefined;
        if (before) {
          const usage = await taxonomyUsage(
            tx,
            input.kind,
            before.databaseId,
            before.id,
          );
          affected = { titles: usage.titles, drafts: usage.drafts };
        }
        if (input.action === "merge") {
          const source = before!,
            destination = snapshot.terms.find(
              (t) =>
                t.databaseId === input.destinationId &&
                t.id.startsWith(input.kind + ":"),
            );
          if (
            !destination ||
            destination.databaseId === source.databaseId ||
            destination.status !== "ACTIVE" ||
            destination.revision !== input.destinationRevision ||
            source.mergedIntoId
          )
            throw new TaxonomyError("CONFLICT");
          if (
            source.condition !== destination.condition ||
            source.condition ||
            source.mediaTypes.some((t) => !destination.mediaTypes.includes(t))
          )
            throw new TaxonomyError("INVALID_INPUT");
          const drafts = await draftRows(tx, source.id);
          if (affected!.titles > 1000 || drafts.length > 100)
            throw new TaxonomyError("TOO_LARGE");
          const impact = await mergePreview(
            tx,
            input.kind,
            source,
            destination,
            snapshot,
          );
          if (impact.impactVersion !== input.impactVersion)
            throw new TaxonomyError("CONFLICT");
          const plan = mergeAliasPlan(
              snapshot,
              input.kind,
              source,
              destination,
            ),
            omittedAliases = plan.omittedAliases;
          const fields = { ...fieldsOf(destination), aliases: plan.aliases };
          if (!taxonomyFieldsSchema.safeParse(fields).success)
            throw new TaxonomyError("INVALID_INPUT");
          validateFields(input.kind, source.id, fields);
          validateFields(input.kind, destination.id, fields);
          if (input.kind === "genres") {
            const refs = await tx.titleGenre.findMany({
              where: { genreId: source.databaseId },
              take: 1001,
            });
            await tx.titleGenre.createMany({
              data: refs.map((r) => ({
                titleId: r.titleId,
                genreId: destination.databaseId,
              })),
              skipDuplicates: true,
            });
            await tx.titleGenre.deleteMany({
              where: { genreId: source.databaseId },
            });
          } else {
            const refs = await tx.titleKeyword.findMany({
              where: { keywordId: source.databaseId },
              take: 1001,
            });
            await tx.titleKeyword.createMany({
              data: refs.map((r) => ({
                titleId: r.titleId,
                keywordId: destination.databaseId,
              })),
              skipDuplicates: true,
            });
            await tx.titleKeyword.deleteMany({
              where: { keywordId: source.databaseId },
            });
          }
          for (const draft of drafts) {
            const document = editorialDocumentSchema.parse(draft.data),
              selection =
                document.edits.canonicalTaxonomy ?? emptyTaxonomySelection(),
              key = input.kind === "genres" ? "genreIds" : "keywordIds";
            const updated = {
              ...selection,
              [key]: [
                ...new Set(
                  selection[key].map((id) =>
                    id === source.id ? destination.id : id,
                  ),
                ),
              ],
            };
            if (!destination.mediaTypes.includes(document.source.title.type))
              throw new TaxonomyError("REFERENCED");
            const changed = await tx.editorialImportDraft.updateMany({
              where: {
                id: draft.id,
                revision: draft.revision,
                status: { not: "DISCARDED" },
              },
              data: {
                data: JSON.parse(
                  JSON.stringify({
                    ...document,
                    edits: { ...document.edits, canonicalTaxonomy: updated },
                  }),
                ) as Prisma.InputJsonValue,
                revision: { increment: 1 },
                status: "WORKING",
                lastEditorId: staff.userId,
              },
            });
            if (changed.count !== 1) throw new TaxonomyError("CONFLICT");
          }
          if (input.kind === "genres") {
            await tx.genre.update({
              where: { id: source.databaseId },
              data: {
                status: "RETIRED",
                retiredAt: new Date(),
                mergedIntoId: destination.databaseId,
                revision: { increment: 1 },
              },
            });
            await tx.genre.update({
              where: { id: destination.databaseId },
              data: { aliases: fields.aliases, revision: { increment: 1 } },
            });
          } else {
            await tx.keyword.update({
              where: { id: source.databaseId },
              data: {
                status: "RETIRED",
                retiredAt: new Date(),
                mergedIntoId: destination.databaseId,
                revision: { increment: 1 },
              },
            });
            await tx.keyword.update({
              where: { id: destination.databaseId },
              data: { aliases: fields.aliases, revision: { increment: 1 } },
            });
          }
          const operationId = randomUUID();
          await writeAudit(tx, {
            actorId: staff.userId,
            actorRoles: [...staff.roles],
            action: "catalogue.taxonomy.merged",
            targetType:
              input.kind === "genres" ? "taxonomyGenre" : "taxonomyKeyword",
            targetId: source.databaseId,
            result: "SUCCESS",
            requestId,
            reason: input.reason,
            changes: {
              taxonomyStatus: { before: source.status, after: "RETIRED" },
              taxonomyAliases: {
                before: [...destination.aliases],
                after: fields.aliases,
              },
              taxonomyMerge: {
                operationId,
                sourceId: source.databaseId,
                destinationId: destination.databaseId,
                titleAssociations: affected!.titles,
                drafts: drafts.length,
                omittedAliases,
              },
            },
          });
          return { id: destination.databaseId, operationId, affected };
        }
        const stableId =
          before?.id ??
          `${input.kind}:${input.action === "create" ? input.slug : ""}`;
        const fields =
          input.action === "create" || input.action === "update"
            ? input.fields
            : fieldsOf(before!);
        fields.mediaTypes.sort(
          (a, b) =>
            ["MOVIE", "SERIES", "GAME"].indexOf(a) -
            ["MOVIE", "SERIES", "GAME"].indexOf(b),
        );
        if (
          before &&
          ((input.action === "update" &&
            (
              ["name", "definition", "aliases", "mediaTypes", "group"] as const
            ).every(
              (key) =>
                JSON.stringify(before[key]) === JSON.stringify(fields[key]),
            )) ||
            (input.action === "restore" && before.status === "ACTIVE") ||
            (input.action === "retire" && before.status === "RETIRED"))
        )
          return { id: before.databaseId, unchanged: true };
        validateFields(input.kind, stableId, fields);
        if (input.action !== "retire")
          collision(
            snapshot,
            input.kind,
            fields,
            before?.slug ?? (input.action === "create" ? input.slug : ""),
            before ? [before.databaseId] : [],
          );
        if (before && input.action === "update") {
          const usage = await taxonomyUsage(
            tx,
            input.kind,
            before.databaseId,
            before.id,
          );
          if (
            [...usage.titleTypes, ...usage.draftTypes].some(
              (r) => !fields.mediaTypes.includes(r.type),
            )
          )
            throw new TaxonomyError("REFERENCED");
          if ((usage.titles || usage.drafts) && !input.confirmImpact)
            throw new TaxonomyError("CONFIRM_IMPACT");
        }
        if (
          before &&
          input.action === "update" &&
          (before.definition !== fields.definition ||
            JSON.stringify(before.mediaTypes) !==
              JSON.stringify(fields.mediaTypes))
        ) {
          const drafts = await draftRows(tx, before.id);
          if (drafts.length > 100) throw new TaxonomyError("TOO_LARGE");
          for (const draft of drafts) {
            const changed = await tx.editorialImportDraft.updateMany({
              where: {
                id: draft.id,
                revision: draft.revision,
                status: { not: "DISCARDED" },
              },
              data: {
                revision: { increment: 1 },
                status: "WORKING",
                lastEditorId: staff.userId,
              },
            });
            if (changed.count !== 1) throw new TaxonomyError("CONFLICT");
          }
        }
        if (input.action === "restore" && before!.mergedIntoId)
          throw new TaxonomyError("REFERENCED");
        const status =
          input.action === "retire"
            ? "RETIRED"
            : input.action === "restore" || input.action === "create"
              ? "ACTIVE"
              : before!.status;
        const data = {
          name: fields.name,
          definition: fields.definition,
          mediaTypes: fields.mediaTypes,
          aliases: fields.aliases,
          status,
          ...(input.action === "retire"
            ? { retiredAt: new Date() }
            : input.action === "restore" || input.action === "create"
              ? { retiredAt: null }
              : {}),
          requiresAnimeEvidence: ["keywords:yaoi", "keywords:yuri"].includes(
            stableId,
          ),
        } as const;
        let id: string;
        if (input.action === "create") {
          const created =
            input.kind === "genres"
              ? await tx.genre.create({
                  data: { ...data, stableId, slug: input.slug },
                })
              : await tx.keyword.create({
                  data: {
                    ...data,
                    stableId,
                    slug: input.slug,
                    type: "KEYWORD",
                    group: fields.group,
                  },
                });
          id = created.id;
        } else {
          const changed =
            input.kind === "genres"
              ? await tx.genre.update({
                  where: { id: before!.databaseId, revision: input.revision },
                  data: { ...data, revision: { increment: 1 } },
                })
              : await tx.keyword.update({
                  where: { id: before!.databaseId, revision: input.revision },
                  data: {
                    ...data,
                    group: fields.group,
                    revision: { increment: 1 },
                  },
                });
          id = changed.id;
        }
        const after = (await readTaxonomy(tx)).terms.find(
          (t) => t.databaseId === id,
        )!;
        await writeAudit(tx, {
          actorId: staff.userId,
          actorRoles: [...staff.roles],
          action: `catalogue.taxonomy.${input.action === "create" ? "created" : input.action === "update" ? "updated" : input.action === "retire" ? "retired" : "restored"}`,
          targetType:
            input.kind === "genres" ? "taxonomyGenre" : "taxonomyKeyword",
          targetId: id,
          result: "SUCCESS",
          reason: input.reason,
          requestId,
          changes: {
            ...auditChanges(before ?? null, after),
            ...(affected ? { taxonomyImpact: affected } : {}),
          },
        });
        return { id, affected };
      },
      { timeout: 30000 },
    );
  }
  return {
    mutate,
    async previewMerge(
      kind: TaxonomyKind,
      sourceId: string,
      destinationId: string,
    ) {
      return db.$transaction(
        async (tx) => {
          await lockTaxonomy(tx);
          const snapshot = await readTaxonomy(tx);
          const source = snapshot.terms.find(
              (t) => t.databaseId === sourceId && t.id.startsWith(kind + ":"),
            ),
            destination = snapshot.terms.find(
              (t) =>
                t.databaseId === destinationId && t.id.startsWith(kind + ":"),
            );
          if (!source || !destination) throw new TaxonomyError("NOT_FOUND");
          return mergePreview(tx, kind, source, destination, snapshot);
        },
        { timeout: 30000 },
      );
    },
    snapshot: () => readTaxonomy(db),
    usage: async (kind: TaxonomyKind, id: string) => {
      const r = await row(db, kind, id);
      return taxonomyUsage(db, kind, id, r.stableId!);
    },
    async detail(kind: TaxonomyKind, id: string, audit = false) {
      const r = await row(db, kind, id);
      return {
        usage: await taxonomyUsage(db, kind, id, r.stableId!),
        history: audit
          ? await db.adminAuditEvent.findMany({
              where: {
                OR: [
                  {
                    targetId: id,
                    targetType:
                      kind === "genres" ? "taxonomyGenre" : "taxonomyKeyword",
                  },
                  {
                    action: "catalogue.taxonomy.merged",
                    changes: {
                      path: ["taxonomyMerge", "destinationId"],
                      equals: id,
                    },
                  },
                ],
              },
              orderBy: { createdAt: "desc" },
              take: 10,
              select: {
                action: true,
                actorId: true,
                createdAt: true,
                reason: true,
                changes: true,
                result: true,
                requestId: true,
              },
            })
          : [],
      };
    },
  };
}
