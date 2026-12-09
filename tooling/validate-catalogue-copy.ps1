param(
    [Parameter(Mandatory)]
    [ValidatePattern('^townhawll_catalogue_[a-z0-9_]+_test$')]
    [string]$ScratchDatabase
)

$ErrorActionPreference = 'Stop'
function Read-SchemaLines([string]$Database) {
    $lines = docker exec townhawll-local-postgres-1 pg_dump -U townhawll --schema-only --no-owner --no-privileges --no-comments -d $Database
    if ($LASTEXITCODE -ne 0) { throw "Schema read failed for $Database." }
    $lines | Where-Object { $_ -notmatch '^\\(un)?restrict ' -and $_ -notmatch '^--' -and $_.Trim() } | Sort-Object -CaseSensitive
}
$sourceSchema = @(Read-SchemaLines 'townhawll')
$destinationSchema = @(Read-SchemaLines 'townhawll_ui_dev')
if (Compare-Object $sourceSchema $destinationSchema -CaseSensitive) {
    throw 'Schema definitions differ. Align them before a catalogue copy.'
}

# Stream both data slices directly between databases. No dump containing user
# data is written to disk. The only database this procedure creates is scratch.
$script = @'
set -eu
set -o pipefail
scratch="$1"
source=townhawll
target=townhawll_ui_dev

catalogue='titles movie_metadata series_metadata game_metadata seasons season_provider_mappings title_aliases title_provider_mappings provider_snapshots people person_provider_mappings credits companies company_provider_mappings title_companies franchises franchise_provider_mappings title_franchises genres title_genres keywords title_keywords platforms platform_provider_mappings game_platforms game_system_requirements game_completion_times title_relations watch_providers title_watch_providers video_assets industry_awards industry_award_categories industry_award_entries media_assets media_asset_versions media_variants'
destination='_prisma_migrations users accounts profiles sessions verification_tokens password_reset_tokens staff_role_assignments catalogue_media_controls'
omitted='editorial_import_drafts catalogue_import_operations ai_enrichment_operations ai_enrichment_proposals ai_provider_attempts admin_audit_events'

query() {
    psql -X -qAt -v ON_ERROR_STOP=1 -U townhawll -d "$1" -c "$2"
}
data() {
    from="$1"
    shift
    tables="$1"
    shift
    for table in $tables; do set -- "$@" -t "public.$table"; done
    pg_dump -U townhawll --data-only --no-owner --no-privileges --strict-names "$@" "$from"
}
restore() {
    psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -U townhawll -d "$scratch"
}
fingerprint() {
    database="$1"
    tables="$2"
    for table in $tables; do
        printf "SELECT '%s', count(*), md5(coalesce(string_agg(digest, '' ORDER BY digest), '')) FROM (SELECT md5(to_jsonb(record_value)::text) AS digest FROM public.%s AS record_value) AS hashed;\n" "$table" "$table"
    done | psql -X -qAt -v ON_ERROR_STOP=1 -U townhawll -d "$database"
}

migrations="SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY 1"
[ "$(query "$source" "$migrations")" = "$(query "$target" "$migrations")" ] ||
    { echo 'Applied migration names differ.' >&2; exit 1; }
checksums="SELECT migration_name, checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY 1"
if [ "$(query "$source" "$checksums")" != "$(query "$target" "$checksums")" ]; then
    echo 'Migration checksums differ. Scratch will preserve the destination history.'
fi
known=$(printf '%s\n' $catalogue $destination $omitted | LC_ALL=C sort)
actual=$(query "$target" "SELECT tablename FROM pg_tables WHERE schemaname='public'" | LC_ALL=C sort)
[ "$actual" = "$known" ] ||
    { echo 'Table set changed. Review the copy allowlist first.' >&2; exit 1; }
[ "$(query "$target" 'SELECT count(*) FROM titles')" = '0' ] ||
    { echo 'The initial copy requires an empty destination catalogue.' >&2; exit 1; }
for table in $omitted; do
    [ "$(query "$target" "SELECT count(*) FROM public.$table")" = '0' ] ||
        { echo "Destination has local $table records. Preserve them before preparing the copy." >&2; exit 1; }
done
[ "$(query "$source" "SELECT count(*) FROM media_asset_versions WHERE status IN ('PENDING','PROCESSING','DELETING') OR dispatch_after IS NOT NULL OR claim_token IS NOT NULL")" = '0' ] ||
    { echo 'Drain source media jobs before copying.' >&2; exit 1; }
[ "$(query "$source" "SELECT count(*) FROM catalogue_import_operations WHERE status IN ('PENDING','RUNNING')")" = '0' ] ||
    { echo 'Drain source catalogue import jobs before copying.' >&2; exit 1; }

# createdb fails if the scratch name already exists, so reruns cannot overwrite it.
createdb -U townhawll "$scratch"
pg_dump -U townhawll --section=pre-data --no-owner --no-privileges "$target" | restore
data "$source" "$catalogue" | restore
if ! (data "$target" "$destination" | restore) 2>/dev/null; then
    echo 'Could not restore the destination user records into scratch.' >&2
    exit 1
fi
pg_dump -U townhawll --section=post-data --no-owner --no-privileges "$target" | restore

[ "$(fingerprint "$source" "$catalogue")" = "$(fingerprint "$scratch" "$catalogue")" ] ||
    { echo 'Source catalogue values differ from scratch. Check for concurrent source changes.' >&2; exit 1; }
[ "$(fingerprint "$target" "$destination")" = "$(fingerprint "$scratch" "$destination")" ] ||
    { echo 'Destination user or migration records differ from scratch.' >&2; exit 1; }
echo "Validated scratch $scratch. Neither development database was replaced."
query "$scratch" "SELECT publication_status, count(*) FROM titles GROUP BY publication_status ORDER BY 1"
'@

docker exec townhawll-local-postgres-1 sh -c ($script -replace "`r", '') catalogue-copy $ScratchDatabase
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
