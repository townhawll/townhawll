# Background Worker

Consumes versioned `{ version: 1, operationId }` messages from the AI enrichment
queue. PostgreSQL owns operation state, attempts and reviewable proposals; queue
messages contain no prompts, documents or credentials. AI output never edits a
draft or creates a canonical title.

The Next.js admin composition in `src/lib/ai-enrichment.ts` uses
`@townhawll/ai/server`. An authorized request commits its operation, dispatch
intent and audit before publishing through Cloudflare's external Queue HTTP API.
Give its server-only API token **Queues Edit** for the intended account.
Registered tasks include grounded overview/genre proposals and a small
structured connectivity check. Feature actions supply trusted task definitions,
never client-supplied prompts or schemas. See
[editorial enrichment](../../docs/engineering/editorial-enrichment.md) for
review and acceptance rules.

## Bindings and configuration

Each environment has one enrichment queue, one dead-letter queue (DLQ), one
Worker and a two-minute recovery Cron. Names are in `wrangler.jsonc`.

- `HYPERDRIVE`: PostgreSQL binding, **query caching disabled**. Production's ID
  is deliberately unset. Use the existing database schema and migration history.
- `AI_ENRICHMENT_QUEUE`: native queue producer binding, also consumed here.
- Secrets: `REDIS_URL`, `GROQ_CREDENTIALS_JSON`.
- Optional settings: `GROQ_MODEL`, `GROQ_MODEL_PRICING_JSON`,
  `AI_EXECUTION_TIMEOUT_MS` (default 45000), `AI_RECOVERY_BATCH_SIZE` (default
  10).
- Next.js producer environment: `CLOUDFLARE_ACCOUNT_ID`,
  `AI_ENRICHMENT_QUEUE_ID`, `CLOUDFLARE_QUEUES_API_TOKEN`.

Prisma and Redis connections are created and closed inside invocations. Shared
packages provide execution (`ai`), Groq/HTTP (`integrations`), database (`db`),
cooldowns (`cache`), configuration and observability. Node/Vercel clients retain
their existing behavior. Both Prisma clients use the same schema.

## Development and tests

Run commands from the repository root. Copy `.dev.vars.example` to an ignored
`apps/workers/.dev.vars` and configure local services. Set
`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` in the root `.env` or
your shell to the local migrated PostgreSQL URL. The root `.env.example`
includes a commented example for the default Compose database. This is separate
from `DATABASE_URL`; it never falls back to a hosted database automatically.
Then:

```sh
pnpm --filter @townhawll/db generate
pnpm dev:workers
pnpm --filter @townhawll/workers test
pnpm --filter @townhawll/workers build
```

`pnpm dev` starts only web and admin; missing local Worker configuration cannot
stop those servers. `pnpm dev:workers` loads the root `.env` and forwards the
Hyperdrive setting through Turbo. Worker-specific secrets belong in `.dev.vars`.
Local Wrangler queues are separate from Cloudflare's hosted queues. The local
development launcher invokes the existing scheduled outbox recovery handler
every five seconds, which publishes pending PostgreSQL operations into the local
native queue. No hosted queue token is needed for this local path. Both database
URLs must match and use a loopback host; the launcher refuses hosted databases.
Production continues using the external Queue HTTP producer and Cloudflare Cron
for AI without this launcher.

## Notification maintenance

The `10 * * * *` cron runs release notifications and retention cleanup at minute
10 of each UTC hour. It uses the environment's existing Hyperdrive binding
directly, with query caching disabled. Production requires replacing the
placeholder Hyperdrive ID and applying the Library status timestamp migration
before enabling or deploying the cron. The job needs no additional secrets.

Release notifications use the canonical date-only field at midnight UTC and look
back over the current UTC date and the six preceding dates. The job skips
approximate dates, early access, cancelled or delayed titles, and titles created
on or after release. The recipient must have entered an eligible Library status
before release and still hold it. Existing Library rows use their last write as
the conservative starting timestamp when no status history exists. Each title
and recipient pair can be delivered once. Cleanup deletes up to 2,000 expired
inbox rows per run in batches of 500 and keeps the delivery keys.

To run both jobs once against the loopback database in the root `.env`, apply
migrations and generate Prisma Client, then run:

```sh
pnpm --filter @townhawll/workers notifications:run
```

## Catalogue artwork

Saving approved artwork to the catalogue records a pending media version and its
dispatch time in PostgreSQL. After the transaction commits, the Vercel admin and
web apps can publish newly reserved artwork and cover operations directly to the
media queue using `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_QUEUES_API_TOKEN` (Queues
Edit), and `CATALOGUE_MEDIA_QUEUE_ID`. Use the queue ID for the environment's
media queue, distinct from `AI_ENRICHMENT_QUEUE_ID`. Next.js keeps the
post-response publication work alive through `after()`. The five-minute recovery
tick still sends due versions through the native `CATALOGUE_MEDIA_QUEUE`
binding, including when immediate publication is unconfigured or fails. The
consumer sends the version UUID to the Node.js processor over HTTP and
acknowledges only after the result is known. Retryable deliveries use bounded
backoff and the configured media DLQ. Inspect exhausted deliveries in the DLQ
and use the editor's retry action after resolving the cause.

Use the `townhawll-media-development`, `townhawll-media-staging` or
`townhawll-media` queue and the corresponding `-dlq` queue. Provision the hosted
queues in the same jurisdiction. Set `MEDIA_PROCESSOR_ORIGIN` to the processor's
HTTPS origin and set `MEDIA_PROCESSOR_INVOCATION_SECRET` as a Worker secret with
the same value configured on the processor. Loopback HTTP is available for local
testing. Both the Worker and processor must use the same database as the admin
app.

For shared development against Supabase, download the project's server CA
certificate from **Dashboard → Database Settings**. Set both `DATABASE_URL` and
`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` to the same
PostgreSQL URL with `sslmode=verify-full` and
`sslrootcert=<path-to-downloaded-ca>`. URL-encode the certificate path. Shared
Worker startup rejects URLs without full hostname verification and a root CA.
The same URL configures Prisma CLI and the Node.js Prisma adapter used by web,
admin and media-processor; no TLS verification is disabled. Local Docker URLs
remain unchanged and need no certificate.

Locally, apply the committed migrations to the local development database. In a
second shell, start the processor from the repository root.

```powershell
$env:MEDIA_PROCESSOR_HOST = '127.0.0.1'
node --env-file=.env node_modules/turbo/bin/turbo run dev --filter=@townhawll/media-processor
```

Set the invocation secret in that shell or the ignored root `.env` and put the
same value in the ignored Worker `.dev.vars` with
`MEDIA_PROCESSOR_ORIGIN=http://127.0.0.1:8080`. Start `pnpm dev:workers` and
`pnpm dev` as usual. The editor shows persistent artwork progress after **Save
to catalogue**.

For version history and rollback, the admin server also needs
`MEDIA_PROCESSOR_ORIGIN` and the matching `MEDIA_PROCESSOR_INVOCATION_SECRET`.
The browser requests these actions through the authenticated editorial API.

Set `MEDIA_INGESTION_ENABLED=false` in admin to pause new media approvals and
manual retries. Set `MEDIA_PROCESSING_ENABLED=false` on the Worker and processor
to pause delivery and execution while retaining pending work.
`MEDIA_MAINTENANCE_ENABLED=false` pauses cleanup and reconciliation
independently. Set it on the Worker to pause scheduled maintenance and on the
processor to pause maintenance execution.

Technical admins can also pause these catalogue-media functions from
`/system/kill-switches`. The controls are scoped to the current PostgreSQL
environment. An environment variable set to `false` takes precedence over an
admin resume. The processing control gates outbox recovery and processor
execution. The maintenance control gates processor maintenance. Pauses do not
cancel work already executing.

Each Worker environment uses the following Cloudflare Cron schedules (UTC):

| Schedule      | Catalogue media action                                                                                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `*/5 * * * *` | Publish due PostgreSQL media dispatch intents through this environment's native queue.                                                                                                       |
| `0 * * * *`   | Inspect up to 10 interrupted operations. Resume eligible cleanup using its existing claim and restore the dispatch intent for currently selected processing versions that can safely resume. |
| `15 3 * * *`  | Clean up to 20 eligible inactive versions under the existing 30-day retention and failed-media rules.                                                                                        |

The hourly and daily runs call the processor using the same origin and Bearer
secret as queue delivery. When processing is paused, the hourly job can still
resume cleanup, and pending processing remains in PostgreSQL. The local launcher
ticks AI and media dispatch every five seconds. To run hourly reconciliation or
daily cleanup manually, send a GET request to Wrangler's
`/cdn-cgi/local/scheduled?cron=<URL-encoded expression>` using an isolated local
test database and development storage.

For the scoped artwork cleanup rollout, apply
`20261227000000_preserve_catalogue_media_cleanup_scope` before deploying the
updated media processor. Pause maintenance and drain old cleanup executions
before switching processor versions. Resume maintenance after all requests use
the updated processor. The existing Worker schedule and request contracts stay
the same. A scoped reservation retains its catalogue title across retries.
Interrupted reservations created before the migration have no stored title;
recovery checks the whole artwork slot for shared credits and pending
replacements in addition to the active version and object ownership checks.

For database-backed tests, use an isolated local database ending in `_test`,
apply committed migrations and set `DATABASE_URL`, `REDIS_URL`,
`TOWNHAWLL_DB_INTEGRATION=1` and `TOWNHAWLL_WORKER_INTEGRATION=1`. Wrangler
tests deliver native queue messages using real PostgreSQL/Redis and mocked Groq
HTTP. Ordinary CI needs no hosted provider credentials or deployment.

The opt-in `test:live` sends one tiny structured operation through the external
producer and deployed staging consumer. It requires `TOWNHAWLL_AI_LIVE=1`,
`AI_STAGING_DATABASE_URL`, `AI_STAGING_ACTOR_ID`, `AI_STAGING_DRAFT_ID`,
producer variables and Groq configuration matching the Worker. Supply an
authorized actor and a dedicated, saved staging draft. It retains
operation/attempt/audit evidence; it does not create or edit titles. This tests
the shared Next.js producer service from Node, not a deployed Vercel
browser/session flow.

## Deployment

Collection and franchise cover uploads also use the catalogue media outbox,
queue, and processor. The app stages the original in private storage and keeps
the previous cover active until a single 16:9 WebP is ready. Cover jobs use the
same processing switch. They clean up temporary and detached objects after
activation or through subsequent dispatch and maintenance runs. Archive and
cover removal fence in-flight replacements.

The apps and media processor must share the same private storage. For R2,
configure the same existing `R2_PRIVATE_BUCKET_NAME` and credentials in all
three processes. The local storage driver uses the checkout's shared private
storage directory. Apply the cover job migration and restart the apps, Worker,
and media processor together so all processes load the new queue contract and
Prisma Client.

Provision environment-specific queue and DLQ names from `wrangler.jsonc` with
`wrangler queues create <name>`. Configure Hyperdrive against the intended
database with caching disabled, and apply the repository's existing migrations
through the normal database process. Do not point staging at production.

Set secrets using `wrangler secret put <name> --env staging`, then explicitly
run:

```sh
pnpm --filter @townhawll/workers exec wrangler deploy --env staging
```

Production follows the same process with `--env production` after replacing the
placeholder Hyperdrive ID and verifying its settings. No PR deploys
automatically. `GET /health` is the only HTTP endpoint and returns no
configuration or job data.

## Recovery and operations

Claims and fenced leases prevent concurrent owners; a completed/cancelled/stale
operation is skipped. Successful receipt, validated proposal and completion are
durable before acknowledgement. Uncertain provider outcomes fail safely instead
of automatically rebilling. This is at-least-once delivery, not exactly-once LLM
billing.

Known rate limits and safe transient failures release the lease and set a
durable due time. Cron publishes due work in bounded, claimed batches.
Failed/uncertain publishes recover through the same outbox. Limits: five
provider attempts, eight execution claims and twenty dispatch claims per
operation. The queue uses batch size one, concurrency two and five delivery
retries. Transport/database failures retry with bounded delays; exhausted
deliveries go to the DLQ.

Inspect DLQ messages through the Cloudflare dashboard or a separately configured
pull consumer. Inspect the referenced operation and attempts before redrive.
Republish the same valid envelope only when execution is safe; terminal
operations remain terminal. Never clear unknown provider receipts to force
another billable call. DLQ data is transport, not the operation history.

Use safe `ai.dispatch.*`, `ai.queue.*`, `ai.execution.*`, `ai.recovery.*` and
`groq.*` logs with operation/request IDs. Redis diagnostics identify
configuration, connectivity or command failures without logging URLs or secrets.
Check queue bindings, migrations, Hyperdrive caching, secrets and due/lease
timestamps first.
