# Editorial enrichment and proposal review

The admin import wizard compares immutable provider descriptions with optional
AI proposals. Provider and AI text start read-only. An editor explicitly chooses
the provider text, accepts a persisted AI proposal, or writes custom text before
the final editable overview appears. Switching sources requires confirmation
before replacing existing text. Ordinary draft saving preserves the selected
source and manual edits. Older drafts with an explicit overview correction
resume as custom editorial text.

`packages/ai` owns bounded evidence, task prompts, output contracts, durable
execution and authorized proposal review. Provider identity, original year,
description, genre references, exact-title IGDB storyline and supported game
modes form the evidence package. Credits, season plots, images, system
requirements and keyword lists are excluded. The Steam supplement currently has
no descriptive prose and supplies no overview evidence. No additional provider
or research requests are made.

The built-in generator prioritizes supported character names, settings and
concrete story events or player actions. Movies lead with the premise and its
personal stakes, series describe the recurring setup, and games lead with the
activity that defines play. The built-in generator prefers roughly 180–350
characters and two or three sentences, with shorter prose when it covers the
setup. It omits later developments even when the provider describes them. The
built-in generator uses supplied evidence, while the copyable prompts ask for
independent research. Already queued operations retain the prompt recorded in
their receipt.

The `overview-genres.v1` task uses the current PostgreSQL taxonomy snapshot
saved with its operation. It suggests only active, applicable canonical genre
IDs. Provider label matches, AI suggestions and final selections remain
separate. Discovery keywords use their own `discovery-keywords.v1` task and the
existing keyword selector. Manual selection, provider matches, conditional rules
and excluded identities remain authoritative. Anime classification is never
generated or inferred.

## Research prompts

The editor's **AI Research Prompts** dialog prepares text for manual use in an
external research tool. Draft identity, selected scope and the approved taxonomy
shape the prompt. Verification can include current values from the selected
field groups, using a public-field projection of the draft. Only the admin's
explicit copy action writes the generated prompt to the clipboard. The toolkit
leaves the draft and background enrichment untouched. Research results remain
outside this workflow until an editor independently reviews and enters the
applicable values.

Complete research asks for verification status, source links and caveats by
field. Missing-field research carries the relevant specialized guidance and
taxonomy options, while respecting explicit clears and completed review sections
for empty classifications and relationships. An unreviewed empty taxonomy
selection is treated as a research lead. Availability defaults to India and can
be scoped to another supported region.

## Execution and review

Creating a new provider-backed draft independently attempts to enqueue overview/
genre and keyword enrichment after the draft commits. Missing configuration or
optional AI failure cannot prevent draft creation. Resuming a draft or
refreshing the editor does not create another job. Editors may explicitly
regenerate overview/genres in Basics or keywords in Classification. Generation
commits an operation and dispatch intent, then publishes its ID through the
existing Queue producer. The Worker uses the existing Groq router and persists
receipts and validated proposals; browser polling only reads status. Closing the
browser does not cancel committed work.

Overview and genres have independent semantic validation. A missing description,
invalid references or unusable overview withholds that section while retaining
supported genres. Unknown, retired, inapplicable, duplicate or ungrounded genres
are withheld without erasing a usable overview. Invalid response structure still
fails the operation. Other enrichment operations and final editorial selections
are never cleared by a failed run.

Chronology, potential revelations, season-specific leakage, stronger wording
than the cited source, and unsupported game mechanics produce review notes where
detectable. Provider-only genre rationales state the matching label. Fighting
requires descriptive evidence, and release years alone cannot support claims
about a narrative's historical setting. These lexical checks do not prove
factual accuracy. Provider citations are attribution, not independent fact
verification. Editors must review every proposed description and genre.

## Persistence and concurrency

`EditorialImportDraft.data.edits.overviewSelection` records PROVIDER, AI or
CUSTOM, with an operation reference for AI. The actual text uses the existing
`changes.title.overview` field; no additional canonical overview column exists.
Server-validated `aiReviews` retain individual overview/genre/keyword decisions
and the revision produced by each acceptance. Ordinary saves cannot forge this
history or attach a new AI operation reference.

Acceptance loads the persisted proposal, checks editorial permissions,
ownership, draft revision, newest operation and current taxonomy, then uses the
existing draft-save repository inside a transaction. Individual decisions
advance a revision chain so the remaining suggestions can be reviewed.
Navigation progress and authorized AI decisions carry eligible sibling
operations across revisions. Draft edits and successful final review also carry
the current overview and genre operation forward because its provider evidence
is immutable. Choosing an AI overview saves any pending draft edits before
submitting the proposal decision. Server-owned review receipts cannot be forged
by draft-save requests. Concurrent edits conflict instead of overwriting. An
edited final overview requires explicit replacement confirmation. Rejecting a
suggestion never removes independently selected genres, keywords or final text.

## Discovery keywords

The Worker consumes the operation's server-created active/applicable PostgreSQL
taxonomy snapshot. Vocabulary is never loaded from the migration bootstrap at
runtime. Exact provider identity, original year and bounded normalized provider
description excerpts form the keyword context. Raw provider keyword/genre tags,
credits, technical requirements, media and final editorial prose are not keyword
evidence. Steam currently supplies no descriptive prose. No research or extra
provider requests are performed.

The model references server-owned excerpt IDs; it never supplies the quoted
evidence text. Validation restores those quotations, checks current eligibility,
deduplicates identical IDs and rejects malformed items, unavailable taxonomy IDs
and invalid citations. Output count, text lengths and storage size are bounded.
Invalid envelopes fail safely; individual invalid items do not discard valid
siblings. Zero retained suggestions is a successful, reusable result, never a
reason to retry automatically.

Editors judge relevance, meaning, prominence, spoilers and overlapping discovery
angles. The backend does not require literal keyword/alias wording, apply
keyword-specific support regexes, infer contradictions, reject later-season
phrases or remove different keywords for sharing evidence. The model's declared
basis is labelled as AI-reported, not independently verified. An AI-reported
spoiler flag becomes a review note, not a rejection. Writing and relevance
guidance remains in the prompt. Exact quotations prove traceability, not
semantic correctness. Description clipping can omit later evidence. Conditional
Yaoi/Yuri classifications remain in the manual source-evidence workflow and are
not proposed by AI. Model-knowledge mode is not implemented: no unverified
memory is silently mixed into this task, and no inert knowledge-mode button is
shown.

The existing keyword selector displays final selections, persisted AI proposals,
provider matches and searchable vocabulary separately. Add/Reject loads the
stored proposal, revalidates identity, evidence and current taxonomy, then
merges only an explicitly accepted keyword into the existing selection. Reject
never deletes a separately selected item. Regeneration replaces the current
proposal view without clearing accepted/manual selections or overview/genre
proposals. Draft save/resume and final accepted-content submission use the
existing canonical taxonomy selection fields; no canonical catalogue
associations are created during review. No new Prisma models or migrations are
required.

The current `editorial-keywords.v2` policy replaces the earlier wording-based
policy. Old proposals and diagnostics remain readable but become stale and
cannot be accepted or reused as current results. Explicit regeneration creates
an operation under the current policy; previously withheld suggestions cannot be
recovered from the filtered historical proposal. Existing accepted selections
are preserved. Acceptance rechecks citation integrity and taxonomy eligibility
without making a semantic relevance judgment.

The final accepted-content service retains overview selection metadata alongside
the validated submission. The catalogue save persists the chosen text and
taxonomy through the same transaction as other approved editorial data.
Generation never creates titles or changes editorial selections.

Franchise discovery returns leads for lookup. AI results omit provider-known
groups and continuities and withhold game-related spin-off claims from the
screen spin-off workflow. Adaptation and game relationship evidence remains in
provider-first discovery. Editors select memberships from provider or catalogue
matches and can dismiss individual AI franchise and spin-off leads. Saved
dismissals survive reopening the draft or regenerating suggestions. Restoring
them makes current matching leads visible again.

Meaningful selections and saved overview changes use append-only audit events
without logging full text. Proposal review and draft changes commit atomically;
audit failure rolls them back. Polling, retries and keystrokes are not activity
events.

## Verification

Unit tests cover bounded evidence, contracts and quality regressions. DOM tests
exercise source selection, editing, replacement confirmation and regeneration.
Database tests cover save/resume, permissions, review revision conflicts and
audit rollback. Wrangler tests use native local queue delivery with real
PostgreSQL and Redis and mocked provider responses. Live checks require an
explicitly configured environment; local mocks do not establish model factual
accuracy or deployed delivery.

An opt-in local live check uses the registered overview task, a disposable
draft, native Worker queue delivery and configured Groq credentials. Set
`TOWNHAWLL_EDITORIAL_AI_LIVE=1`, local `DATABASE_URL` ending in `_test`, and
local `REDIS_URL`, then run
`pnpm --filter @townhawll/workers test:editorial-live` with Groq environment
variables loaded. It makes a small real generation request and prints only the
proposal and reported usage. It does not deploy resources or verify the external
Queue HTTP producer on Vercel.

For one keyword request through that same isolated local queue harness, set
`TOWNHAWLL_KEYWORD_AI_LIVE=1` instead and run
`pnpm --filter @townhawll/workers test:keyword-live`. Only one live-mode flag
should be set. The check retains actual provider usage and accepts a proposal
item only when one was returned; a successful empty result remains valid.
