# Editorial import drafts

The import page (`/content/new`) generates normalized provider data only after
an explicit request. It creates or resumes a PostgreSQL-backed working copy at
`/content/drafts/[draftId]`. Canonical creation requires the separate **Save to
catalogue** action from final review.

## Document and lifecycle

Overview source comparison, explicit selection and AI review are described in
[editorial enrichment](editorial-enrichment.md). Unresolved source choices may
be saved while editing; a known final overview requires an explicit source
decision at review.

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

Wizard navigation is tracked separately from content changes when reviewing AI
suggestions. Progress-only saves still advance the optimistic revision, but
carry eligible completed proposals forward without approving them. Content
changes retain the existing stale-proposal protections.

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
a draft. The canonical write persists both reviewed provider candidates and
manual canonical references to `TitleWatchProvider`, including their optional
`watchUrl` values.

The video editor shows a short trailer/teaser/gameplay shortlist, plus
previously retained videos. Editors can add HTTPS YouTube/Vimeo links and change
labels or categories. Links are parsed into platform IDs; arbitrary URLs are
never fetched. Original provider labels remain in source, and manual entries are
not marked as official or independently verified. Final validation still checks
video format.

Clear conflicts in provider video titles are excluded from the shortlist and
handoff, including a conflicting selection restored from an older draft. Generic
labels retain their uncertain status. The raw provider video inventory remains
available as evidence.

IGDB split-screen and MMO tags require corroboration in the same release's
description before they prefill the editor. Raw provider mode names remain
available for review, and editors can confirm modes manually.

Steam requirements are scoped to the named storefront app, operating system and
tier. If the app name or type does not match the imported release, or the
operating system conflicts with the requirement block, the specs remain
reference material. Compatible automatic rows carry the Steam app ID and
storefront name into the catalogue.

Person portraits live alongside cast/crew details. Exact provider-person
mappings resolve existing canonical people; no name matching or canonical person
creation occurs in draft operations. A person outside the catalogue can be
loaded on demand through the existing provider adapter. Its normalized details
and resolution context are stored with the draft under revision checking,
preserving editorial corrections. Existing canonical people are rechecked on
resume and must be rechecked during the eventual catalogue transaction. Saving a
draft does not update those canonical people.

### Featured contributors

New movie/series drafts initialize separate, editable cast and crew shortlists
from normalized provider credits. Movie cast uses ascending billing order with
provider order for missing/tied billing. Series cast balances billing with
TMDB's person-level episode total when consistent, falling back to the longest
individual role. Once a person has substantial participation, modest episode
gaps count less. At least two usable counts are required for this comparison.
Totals above a known series count are ignored and overlapping roles are never
summed. Automatic shortlists contain up to 12 movie cast members or 15 series
cast members; other credited people remain manually selectable and manual lists
have no such cutoff. Full cast billing and character credits are never rewritten
by shortlist ordering.

For crew, movies prioritize directors and primary writers; co-directors and
co-writers survive the soft size guideline. Story credits are fallbacks when
primary writing credits are unavailable. Series prioritize actual creator and
showrunner credits, with explicit series-writing roles. When neither leader is
supplied, explicit series direction or conservative episode coverage can supply
a fallback. Coverage requires a known series total, at least two episodes and at
least half the series for writers or three quarters for directors. Counts are
never summed across jobs. Producer credits do not establish a showrunner role.
Missing evidence leaves the shortlist empty rather than filling slots. Provider
credit order breaks ties; popularity and names do not establish identity or
priority.

`edits.featuredCast` and `edits.featuredCrew` each store an ordered, unique list
of provider-qualified person references. A person credited in both roles can be
featured in both lists. The draft retains all provider candidates and distinct
jobs. Editors can remove/reorder selections, add an individual recommendation or
feature another credited person from person details. An explicit empty list
remains empty. Older drafts without either field are not silently populated;
recommendations remain individually addable. Resuming or regenerating an
existing draft and refreshing person details never replaces the selection. Games
receive no inferred individual contributors from companies.

Saves validate person identities against the source and currently retained cast
or crew credits for the corresponding list. Existing permission, ownership,
revision and transactional audit rules apply. Catalogue save writes only people
selected in at least one featured list and only their credits in the selected
group. It preserves distinct roles and jobs, with one rank per person and group.
Portrait selections are eligible for processing only for these people. After
import, the canonical People editor can search existing catalogue people and
credited people from that title's original draft. Adding an imported person
resolves their provider identity at save time. During contributor selection, no
canonical person/title is written, no new database model is introduced and no
provider request, model call or background job is needed to calculate
recommendations.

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
rejects later slug changes while allowing ordinary name/date corrections.

Draft validation permits incomplete canonical fields but rejects malformed,
oversized, type-inappropriate or forged media references. Corrections have a 1
MiB limit; normalized evidence has a bounded document budget. Server-held source
evidence cannot be replaced through the save API.

Final review materializes corrections, validates catalogue field semantics,
checks the slug and reruns canonical-wide duplicate detection, including deleted
and unpublished records. Artwork, trailers and certifications remain optional.
Catalogue titles use text for display names. V1 artwork includes posters,
heroes, season posters and person portraits. Possible-match resolution requires
a reason tied to a fingerprint of the current evidence. Exact matches and
truncated checks block readiness. Changed evidence invalidates an earlier
decision.

The server-only `accepted` helper requires the current READY revision and reruns
validation and duplicates. It returns a typed validated submission, requirement
corrections and the primary-video choice. Only selected image/video references
cross that boundary; recommendations remain suggestions. No images are
downloaded, transformed, uploaded or activated by draft operations.

### Saving to the catalogue

After checking the saved draft, **Save to catalogue** rechecks authorization,
the draft revision, the current taxonomy and duplicate evidence. One PostgreSQL
transaction allocates the slug, writes the approved title and relationships,
records the successful import and audit events, and links the immutable
editorial draft to its canonical title. A replay returns that title. A failed
write rolls back the catalogue changes and leaves the draft available to fix and
resubmit. Imported titles start unpublished with approved review status.

Staff with `content.delete` can delete a catalogue title and restore it from the
Catalogue Library's **Deleted titles** view. Both actions check the title
revision and record an audit event. Deletion hides the title from the public
catalogue and normal admin listings while preserving its original ID, provider
mappings, and linked records. Exact provider matches still block reimport.
Restoration returns the same title as unpublished.

Deletion cancels queued title and season artwork jobs. Staff can retry deletion
after active processing and cleanup claims finish. The current artwork, shared
portraits, and R2 objects are preserved. A cancelled replacement can be selected
again after restoration.

The title graph uses accepted field values and existing canonical relations.
Selected artwork creates source references awaiting media processing. Selected
videos include their editorial labels and primary choice. Partial release dates
retain their precision. A game platform association stores the earliest known
accepted launch for that platform. Game relationships are written only when the
other title resolves through an exact provider mapping.

The linked editorial document retains source evidence and material that has no
canonical destination, including other regional platform releases, watch
availability provenance URLs, original person names, credit episode counts and
provider credit IDs, provider diagnostics, and unresolved related-title
identities. A platform with neither an existing mapping nor a provider name
cannot become a canonical platform record. Unselected media, unapproved
suggestions and biography working text remain outside the canonical graph.

## Featured biographies

Featured cast and crew share deterministic biography preparation. Newly
generated drafts prepare only selected people, deduplicated by
provider-qualified identity; the featured editor can prepare missing biographies
after manual selection. Reads are bounded to 50 people per action, three
concurrent requests and a 20-second budget. Existing provider prose is reused
where suitable; sparse profiles use verified person-level credits or a clearly
limited current-credit introduction. There are no model calls, researched
biographies or new background jobs.

Generated prose retains useful professional context, training and source-stated
career progression. It removes attached award clauses without discarding the
independent career statement. Fictional character descriptions are replaced with
title-focused references when supported by verified person-level credits;
otherwise those descriptions are omitted. Debuts are never inferred from the
earliest available credit. Generated prose excludes award and promotional
claims. Verified person-level credits supply title references and release years
where known; character fields are never interpolated. Source prose alone does
not verify an Oscar or another award. Markdown is normalized for display while
original source evidence remains available in the snapshot. An optional
biography rules revision identifies older generated proposals. The explicit
update action can replace untouched generated inputs, including older
raw-provider defaults; manually edited, cleared and accepted text stays intact.
Short fallbacks with unavailable career details remain explicitly retryable.
TMDB appended credits use the validated parent person identity; a missing nested
ID is supported, while an explicitly mismatched ID is rejected.

Server-owned `biographies` and `biographyReviews` are optional, versioned JSON
alongside the existing person snapshots. Older drafts remain readable.
Biographies appear in always-visible, prefilled inputs. The editable input is
the working draft value; saving it never implies acceptance. Explicit acceptance
checks featured membership, staff scope and the current revision, then records
the exact saved input text. This also supports custom text without a provider
proposal. Changing the text requires accepting it again. Missing or unaccepted
featured biographies block final review and the accepted catalogue handoff,
while unfinished drafts can still be saved. Manual corrections, including
explicit empty biographies, survive refresh and resume. Audit records contain
decisions and safe IDs, never biography bodies.

Exact provider mappings reuse existing catalogue biographies without rewriting
them. The current Person model has no separate historical approval metadata, so
all existing nonempty catalogue biographies are protected; the editor does not
claim that their approval history is known. Unchanged text from an exact
catalogue match satisfies review without a new approval action. Draft edits and
new biographies still require acceptance. Corrections and accepted suggestions
remain in the draft until catalogue save. That transaction initializes approved
biographies for new people and preserves existing canonical Person records.

## Editing existing catalogue titles

Catalogue Library lists stored titles by canonical ID. The catalogue editor
saves individual sections under a title row lock and checks the last saved
revision before changing the title or its associations. Import drafts retain
their original evidence. The editor can use that evidence for artwork choices,
and managed artwork still follows the queue, activation and rollback lifecycle.

Editorial approval and publication are separate actions. Publication requires an
approved review, title, overview, original release date or year, the applicable
type metadata and an active verified poster with CARD and MASTER variants. Hero
artwork and other optional media can finish later. Unpublishing returns a title
to draft and removes public page access. Previously public R2 objects remain
governed by the existing artwork retention policy.

## Verification

Run normal format, lint, typecheck, Vitest and app-build checks. Database-backed
tests require the disposable local `_test` database described in
[Catalogue ingestion](catalogue-ingestion.md). They exercise active-draft races,
revision conflicts, persistence/resume, immutable evidence, audit rollback,
discard and canonical catalogue writes.
