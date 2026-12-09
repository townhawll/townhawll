# Catalogue taxonomy management

PostgreSQL is the sole runtime authority for taxonomy identities, names,
definitions, aliases, applicability, keyword groups, lifecycle and revisions.
`Genre` and `Keyword` retain their original primary keys and title
relationships. `stableId` preserves exported identities (`genres:<slug>` /
`keywords:<slug>`) without using those strings as relational primary keys.
Identity and slug are immutable once managed. Spy remains `keywords:espionage`;
Politics remains `keywords:political-intrigue`.

## Initial data and deployment

Migration `20261116000000_manage_catalogue_taxonomy` adds metadata to the
existing models and adopts/seeds the initial 34 unique genres (18 screen / 20
game options) and 105 discovery keywords. It preserves matching existing primary
IDs, relationships and draft JSON. Ambiguous names, aliases or incompatible
keyword namespaces fail the entire migration before adoption. Unapproved legacy
rows remain unreviewed. Historical Betrayal/Class Conflict rows and references
are retained but retired; these identities/aliases cannot become approved
keywords.

`src/taxonomy/bootstrap.ts` is only a version-controlled migration/test dataset.
It is not imported by application runtime code. Routine `taxonomy:sync` and its
CLI were removed: migrations bootstrap once and never overwrite admin changes on
install, startup or subsequent deployment. Runtime counts may grow beyond
105/34; only initial-dataset tests assert those counts.

Deploy committed migrations and generate Prisma Client using the existing
repository workflow, before starting updated apps. There are no new environment
variables or infrastructure dependencies. Never reset an existing database to
install taxonomy management. Review migration failures rather than forcing a
name/alias merge. PostgreSQL upgrade tests use separately created local `_test`
databases and need a test role with `CREATEDB` permission; they never reset the
configured database.

## Management and permissions

The admin page is `/content/taxonomy` under Catalogue. It provides genre/keyword
views, search, lifecycle/content-type/group filters, pagination, full
definitions, aliases, canonical/active-draft usage, recent permitted audit
history and permission-aware actions. The editorial picker remains a separate
assignment interface.

Central permissions `taxonomy.read`, `taxonomy.create`, `taxonomy.update`,
`taxonomy.retire` and `taxonomy.merge` are assigned to ADMIN/OWNER. Content
Editors retain approved selection through existing content permissions.
TECHNICAL_ADMIN gains no editorial mutation authority. Reading audit history
also requires `audit.read`; taxonomy management access does not imply it. All
operations authorize again on the server. Mutations use existing rate limits,
strict bounded Zod input, same-origin JSON request checks and safe errors.

Create/edit supports names, definitions, aliases, applicability and keyword
groups. Every mutation requires a reason; edits with references need an explicit
impact acknowledgement. Names and aliases are compared within their taxonomy
namespace, including canonical slugs. PostgreSQL uniqueness/collision triggers
and transaction advisory locks complement application validation. Restoring a
retired entry checks current collisions again. No similar-name automatic merge
is performed.

Miniseries/Sitcom remain series-only; Mass Movie movie-only; Western Frontier
game-only. Yaoi/Yuri remain screen-only and require an explicit admin anime
decision plus source classification evidence. There is no anime inference.
Narrowing applicability is rejected while affected titles or active drafts still
use an excluded content type. Definition/applicability edits invalidate affected
draft reviews and increment revisions without changing editorial values.

## Retirement, merge and deletion

Retirement prevents new selections, generated vocabulary and final submission,
while preserving existing title relationships, historical slugs and saved draft
references. The picker shows renamed/retired/missing terms without dropping
selections, and allows removal/replacement. Unchanged historical references can
be saved as unfinished work; new invalid references cannot be introduced. Final
acceptance always reads current lifecycle/applicability rules again.

A merge requires explicit equivalence confirmation, source/destination revisions
and a server-generated impact version. The impact covers the actual affected
title identities, duplicate associations, draft revisions and alias transfer.
Changed impact requires a fresh preview. The transaction locks taxonomy rows,
transfers/deduplicates only the source associations, replaces only matching
canonical draft IDs, increments affected draft revisions, invalidates readiness,
retires the source and records the operation UUID/counts. Other draft data and
provider evidence remain intact. Unambiguous aliases transfer; omitted aliases
are reported. Conditional Yaoi/Yuri merges are refused. Reverse merges require a
separate reconciliation workflow; merged sources cannot simply be restored.

Synchronous changes are bounded to 1,000 source title associations, 100 affected
drafts and 16 MiB of affected draft JSON. Oversized work is rejected for a
future reviewed resumable operation; no queue/worker system is introduced here.

Permanent deletion and bulk removal from all titles are intentionally
unavailable. Database delete/truncate guards also prevent accidental taxonomy
purges, including entries referenced only by draft JSON. Existing FK
restrictions remain; no cascading title-association deletion was added.

## Runtime reads and future enrichment

`readTaxonomy` loads fresh database state; there is no process/Redis/Next cache
to invalidate. Server responses use `no-store`, management reloads after
mutations, and the editor provides Refresh Taxonomy without replacing manual
selections. Pure filtering/matching functions accept an explicit database
snapshot. No static vocabulary is an approval fallback. Provider matches use
exact approved names/slugs/aliases and remain unverified suggestions requiring
admin selection.

`generationVocabulary` returns an immutable, versioned, applicable active
snapshot. The future enrichment workflow must persist that trusted
server-created snapshot with its generation request. `validateProposal` checks
proposed IDs against both that snapshot and current database rules, and reports
changed vocabulary. Definition/lifecycle/applicability revisions change the
version and invalidate reuse. Historical proposals are not deleted. These
helpers are not browser acceptance endpoints; client-supplied snapshots must not
become authority. No Groq calls, proposals, generation jobs or public pages are
implemented here.

Future canonical writers must call `resolveCanonicalTaxonomy` inside their
catalogue transaction (with type/anime context). It holds the shared taxonomy
lock, checks current eligibility and resolves stable IDs to existing primary
IDs. Database association triggers provide a final lifecycle/applicability
guard.

## Audit evidence

All taxonomy mutations use the shared authorized service/repository boundary and
`appendAuditEvent` in the same database transaction as the mutation. Audit
failure rolls back metadata, association transfers and draft reconciliation.
No-op updates produce no artificial activity. Actions are
`catalogue.taxonomy.created`, `.updated`, `.retired`, `.restored`, `.merged`;
authenticated denied mutations produce `.denied` separately. Updates record only
changed safe fields; merge records include operation UUID, source/destination
and affected/omitted counts. A representative payload is:

```json
{
  "action": "catalogue.taxonomy.updated",
  "targetType": "taxonomyKeyword",
  "targetId": "database-primary-id",
  "changes": {
    "taxonomyName": { "before": "Previous name", "after": "New name" },
    "revision": { "before": 2, "after": 3 }
  }
}
```

The existing PostgreSQL audit table remains unchanged. New namespaced actions
normally need a validated safe change contract in `packages/audit`, a shared
transactional domain mutation and tests; they do not need database action enums
or routine migrations. Do not accept arbitrary raw payloads. See
[admin audit coverage](admin-audit-coverage.md) for implemented coverage and
gaps.
