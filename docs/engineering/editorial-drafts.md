# Editorial import drafts

The import page (`/content/new`) generates normalized provider data only after
an explicit request. It creates or resumes a PostgreSQL-backed working copy at
`/content/drafts/[draftId]`; it never creates a canonical catalogue title.

## Document and lifecycle

Anime classification is an explicit admin decision for movies, series and games.
The Basics section places an **Is it anime?** Yes/No control below the
description. Neither option starts selected. Provider adapters do not classify
anime, and old provider inferences are ignored when reading drafts. Saved
editorial choices remain authoritative on resume, review and accepted
submission. An unfinished draft can be saved without a choice; final review
requires Yes or No. The existing `isAnime` field is used; no animation-style
column is needed.

`EditorialImportDraft` stores a UUID, creator/last editor, qualified provider
identity, title type, current section, revision and timestamps. Its versioned
JSON document separates immutable normalized provider evidence from sparse
editorial corrections, media selections and duplicate-resolution evidence. It
does not store credentials, image bytes or unrestricted raw API responses.

The seven sections cover basic information, media, classifications, languages
and availability, people and relationships, additional metadata and final
review. Optional information may remain unknown. Taxonomy and related entities
retain provider identities until explicit canonical resolution; changing a label
does not approve or create a canonical entity.

The normalized age display buckets are `3+`, `7+`, `13+`, `16+` and `18+`. `3+`
replaces the former `All ages` label without replacing raw certification labels
or provenance. Legacy draft snapshots normalize this derived label on read;
updates retain the original immutable source JSON. A separate data migration
renames existing canonical `Title.normalizedAgeRating` values only. Unrated,
unsupported and missing classifications remain unknown.

Approved genres and discovery keywords begin unselected in a separate canonical
selection field. Provider label matches remain suggestions and preserve their
external references. See [approved catalogue taxonomy](catalogue-taxonomy.md)
for database authority, lifecycle, draft compatibility and bootstrap rules.
Provider availability suggestions are scoped to India and the supported
mainstream services; legacy Hotstar names display as JioHotstar without
inventing a new provider mapping or availability claim. Original multi-region
evidence remains in the source snapshot. Spoken-language metadata never proves a
dubbed track. Editors may add, edit or remove original and dubbed audio
languages without supplying an evidence URL. Interface and subtitle languages
are outside these audio fields.

Production/origin countries use full-name dropdowns with add, change and remove
controls. Country names also appear in review, availability regions and regional
certifications; ISO codes remain the stored values. Manual country corrections
are validated and deduplicated server-side. The shared `countryName` helper is
available for public catalogue rendering when those pages are implemented.

Audio selectors use named common-language choices and retain other valid saved
codes. The server normalizes names/codes and deduplicates manual selections.
IGDB detail requests retain only explicit audio/voice support in
`GameMetadata.audioLanguageCodes`; interface and subtitle support is excluded.
These entries do not establish an original language or verified dub. Editors can
set the game's original audio using the existing primary-language field. Older
draft documents without the audio list remain readable. Canonical game audio
persistence uses the additive `add_game_audio_languages` migration; the
canonical title creation pipeline remains separate from saving editorial drafts.

Availability entries may have an optional HTTPS `watchUrl` for the specific
title. This is separate from the provider's `sourceUrl`; TMDB availability pages
never become direct watch links automatically. Known platforms use
approved-domain validation, and supplied URLs are never fetched. Empty links are
allowed. Editors can also add entries referencing an existing canonical
`WatchProvider`, with an explicit region and access type. These live in
`edits.manualWatchProviders` and the accepted submission's
`manualWatchProviders` array, keeping canonical provider IDs separate from
external provider identities. Save and final acceptance recheck provider
existence, URL policy and duplicates. No provider or title is created by saving
a draft. The eventual canonical write must persist both reviewed provider
candidates and manual canonical references to `TitleWatchProvider`, including
their optional `watchUrl` values.

The video editor shows a short trailer/teaser/gameplay shortlist, plus
previously retained videos. Editors can add HTTPS YouTube/Vimeo links and change
labels or categories. Links are parsed into platform IDs; arbitrary URLs are
never fetched. Original provider labels remain in source, and manual entries are
not marked as official or independently verified. Final validation still checks
video format.

Person portraits live alongside cast/crew details. Exact provider-person
mappings resolve existing canonical people; no name matching or canonical person
creation occurs in draft operations. A person outside the catalogue can be
loaded on demand through the existing provider adapter. Its normalized details
and resolution context are stored with the draft under revision checking,
preserving editorial corrections. Existing canonical people are rechecked on
resume and must be rechecked during the eventual catalogue transaction. Saving a
draft does not update those canonical people.

A series with only one regular season uses the title poster. For multiple
seasons, season-poster choices appear below the main poster grid. Legacy
single-season poster selections are removed from the editable/accepted
projection while source evidence is retained; no uploaded objects exist to clean
up.

- `WORKING`: editable, possibly incomplete.
- `READY`: the saved revision passed final review. This is not publication,
  catalogue persistence or media activation. Further edits return it to WORKING.
- `DISCARDED`: terminal; editable JSON is cleared while identity and append-only
  audit evidence remain. The user confirms discard first.

One active draft is allowed per provider/entity/external-ID tuple, across staff.
Repeated generation resumes it instead of replacing corrections. Discarding
releases that reservation. Canonical Title DRAFT status and import-operation
execution statuses are independent.

## Saving and authorization

Explicit Save Draft writes corrections and current section. Switching sections
keeps local edits; link navigation and supported browser navigation prompt when
dirty. Refresh restores the last save. Recent authorized drafts appear on the
import page. There is no autosave or collaborative merge.

Every server operation reloads staff authorization and requires
`content.create`. The creator can edit their drafts; `content.override` permits
cross-editor access. Technical permissions alone do not grant editorial access.
Private draft IDs return not-found to other editors. Same-origin JSON requests
are size-bounded and validated; rate limits reuse the shared cache
infrastructure.

Saves compare the expected revision in the database. Conflicts keep local edits
visible and require reloading the newer revision. A partial unique index handles
generation races, and triggers enforce immutable source/identity, terminal
discard and monotonically incremented revisions. Draft changes and safe audit
events commit in the same transaction. Audit payloads contain lifecycle/revision
metadata rather than descriptions, provider payloads or media URLs.

## Validation and accepted-content boundary

Catalogue title URLs use `/games/[slug]`, `/movies/[slug]` and `/series/[slug]`.
The generated preview is `{normalized-title}-{original-release-year}`; series
use their first-air year and games use their own original release, not a later
port or Steam listing. Apostrophes are removed, common Latin characters
transliterated, and word separators collapsed. An unusable ASCII title or
unknown year blocks final acceptance but not saving unfinished work.
Year/month/quarter precision supplies a year without inventing a calendar day. A
known announced year may be used for an upcoming title; later corrections never
rename an existing canonical URL.

The preview follows reviewed title/date changes until canonical creation.
Existing working drafts receive the new preview on read and persist it on
explicit save or successful review. Slug overrides are not accepted from the
client. Existing canonical rows retain their stored slugs, including legacy
formats; there is no automatic backfill.

`allocateTitleSlug` must run inside the same transaction that creates Title. It
uses a PostgreSQL transaction advisory lock and checks the existing global
unique index's namespace, including unpublished/deleted titles. The first
allocation uses the base slug. Collisions use
`{normalized-title}-{TownHawll-title-id}-{year}`, with bounded deterministic
numbered fallbacks for occupied disambiguated forms. Replaying an existing title
ID returns its stored slug. Writers outside this boundary still rely on the
unique index and must not be treated as safe allocation clients. The database
rejects later slug changes while allowing ordinary name/date corrections. No
canonical creation endpoint is introduced by this helper; the eventual save flow
must use it.

Draft validation permits incomplete canonical fields but rejects malformed,
oversized, type-inappropriate or forged media references. Corrections have a 1
MiB limit; normalized evidence has a bounded document budget. Server-held source
evidence cannot be replaced through the save API.

Final review materializes corrections, validates catalogue field semantics,
checks the slug and reruns canonical-wide duplicate detection, including deleted
and unpublished records. Optional artwork, trailers, logos and certifications do
not become mandatory. Possible-match resolution requires a reason tied to a
fingerprint of the current evidence. Exact matches and truncated checks block
readiness. Changed evidence invalidates an earlier decision.

The server-only `accepted` helper requires the current READY revision and reruns
validation and duplicates. It returns a typed validated submission, requirement
corrections and the primary-video choice. Only selected image/video references
cross that boundary; recommendations remain suggestions. No images are
downloaded, transformed, uploaded or activated by draft operations.

The eventual catalogue-save transaction must recheck uniqueness and the draft
revision, resolve external entity/taxonomy references, persist canonical records
and audit atomically. READY is not a permanent authorization or uniqueness
guarantee. A consumed/finalized draft lifecycle belongs with that transaction.

## Verification

Run normal format, lint, typecheck, Vitest and app-build checks. Database-backed
tests require the disposable local `_test` database described in
[Catalogue ingestion](catalogue-ingestion.md). They exercise active-draft races,
revision conflicts, persistence/resume, immutable evidence, audit rollback and
discard without creating canonical titles.
