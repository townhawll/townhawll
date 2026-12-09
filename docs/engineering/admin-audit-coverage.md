# Admin audit coverage

Persistent admin activity is stored in the existing append-only
`admin_audit_events` table. It is distinct from Pino/Sentry diagnostics.

| Operation                                                                        | Persistent coverage                                                                                       |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Taxonomy create/update/retire/restore/merge                                      | Atomic success events with safe before/after metadata; merge UUID and affected counts                     |
| Authorized-user taxonomy mutation denied by permissions                          | Separate DENIED event; unidentifiable unauthenticated requests are not attributed to a fabricated actor   |
| Draft create/save/person resolution/ready/discard                                | Existing transactional events preserved                                                                   |
| Saved draft canonical genres/keywords changed                                    | Safe before/after stable ID collections, only when changed                                                |
| Import operation create/lifecycle transition                                     | Existing transactional events preserved                                                                   |
| Explicit AI enrichment request/cancellation                                      | Atomic success audit with task, draft/operation IDs and safe model/credential labels                      |
| Overview source selection/material saved edits and individual AI proposal review | Safe selection metadata on draft saves; transactional proposal-review events without raw text             |
| AI execution, dispatch, receipts and status polling                              | Operational records/telemetry only; no ordinary activity event                                            |
| Certain ingestion failures/denials                                               | Existing separate failure recording preserved; not universal across all endpoints                         |
| Search, navigation, filters, previews, tab/step changes or typing                | No individual audit event; a saved wizard step is metadata on the save event                              |
| Admin login/logout                                                               | Not currently persistent business-audit coverage; some diagnostic error logs exist                        |
| Owner bootstrap/staff role mutation workflows                                    | No new coverage in this change; extend their own authorized mutation boundaries when implemented/hardened |
| Canonical title editing, approval, publication and unpublication                 | Atomic events include changed section names or before/after lifecycle statuses                            |
| Catalogue media retries and local switch changes                                 | Atomic events identify the retried version or record the previous and new pause state with a reason       |
| Future standalone franchise, person, settings, moderation and awards management  | Require audited domain mutations as those workflows are implemented                                       |

Taxonomy reads and history previews do not create activity. The central audit
list and direct event details at `/system/audit` require `audit.read`.
Taxonomy-specific audit history also requires taxonomy access.

## Adding an audited action

1. Choose a namespaced action and stable actor/target/context fields.
2. Add the smallest safe, typed before/after contract to `packages/audit`.
   Existing action strings and JSON changes normally need no Prisma migration.
3. Validate inputs and authorize the actor in the shared domain service.
4. Commit the mutation and `appendAuditEvent(tx, event)` in one transaction.
   Reuse that boundary from every admin screen, route or internal workflow.
5. Test permission denial, actual changes, no false success on failure, audit
   insertion rollback and safe payload validation. Use real PostgreSQL for
   transactional guarantees. Record appropriate failed attempts separately from
   a rolled-back success transaction.

Never send raw provider responses, credentials or huge unchanged snapshots to
activity logs. Do not make UI click tracking an audit system. Database audit
mutation guards remain in force; append-only history is not a substitute for
scoping access or redacting safe values.

## Keyword proposal review

Keyword Add/Reject uses `ai.proposal.reviewed` with the operation ID, keyword ID
and decision. Draft mutation and audit evidence commit atomically. Existing
`catalogue.draft.saved` keyword-ID changes also cover manual add/remove; source
quotes, prompts and credentials are not audit payloads. Status polling, evidence
expansion and automatic execution do not create admin activity events.

## Featured biographies

`catalogue.draft.biographies_prepared` records a durable featured-person
preparation batch. `catalogue.draft.biography_reviewed` records explicit
acceptance or rejection with the provider-qualified person key, optional
proposal ID and draft revision. Both are atomic with the draft update. Manual
biography changes use the existing explicit draft-save event. Preparation is
operational editing support, not approval or a canonical Person write; no
biography text or raw provider payload is audited.
