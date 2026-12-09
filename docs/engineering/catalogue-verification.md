# Step 10 catalogue verification

The catalogue browser suite runs the real admin and public Next.js apps with
local PostgreSQL and Redis. It opens a separate browser context for each test,
uses real Auth.js session rows for staff fixtures, and blocks browser requests
outside the two local app origins. It uses committed migrations and synthetic
title evidence. External credentials are unnecessary.

## Run the browser suite

1. Start the local services with `pnpm infra:up` and generate both Prisma
   clients with `pnpm db:generate`.
2. Create a fresh database on local PostgreSQL with a name such as
   `townhawll_e2e_catalogue_test`. Export its connection URL as
   `TOWNHAWLL_E2E_DATABASE_URL`. The runner requires a loopback host and the
   `townhawll_e2e_*_test` name pattern.
3. Run
   `DATABASE_URL="$TOWNHAWLL_E2E_DATABASE_URL" pnpm --filter @townhawll/db exec prisma migrate deploy`.
4. Run `pnpm exec playwright install chromium`, then `pnpm test:e2e`. For
   installed Chrome, use `TOWNHAWLL_E2E_CHROME=1 pnpm test:e2e`.
5. Drop only the disposable database created in step 2 after the run. Create a
   fresh database for each run because the audit events are append-only.

The browser runner starts the admin app on loopback port 3101 and the public app
on 3100. It requires both ports to be free and will fail if either is in use.
Migrate the test database before invoking the browser runner.

## Coverage by test boundary

| Workflow                                                                   | Verification                                                                                                                                                                                                         |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider search, normalization, draft ownership and duplicate races        | Provider adapter suites plus `editorial.integration.test.ts` and `ingestion.integration.test.ts` with local PostgreSQL and fixture responses                                                                         |
| Movie, series and game review and catalogue save                           | Browser resumes saved drafts, checks readiness and saves the reviewed revision. Canonical persistence tests validate the stored graph and rollback on conflict.                                                      |
| AI acceptance and background processing                                    | AI integration suites and local native Worker queue tests exercise proposal persistence, explicit acceptance, duplicate delivery and missed dispatch recovery with fixture model responses.                          |
| Media processing, activation, replacement, retry, rollback and maintenance | Processor integration suites use Sharp, PostgreSQL and an injected object store. Local native Worker tests exercise dispatch, cleanup and reconciliation. Browser publication checks use the persisted output shape. |
| Admin library, canonical edits, permissions and publication                | Browser tests exercise filters, pagination, stale tabs, denied mutations, poster requirements and public visibility.                                                                                                 |
| Activity, operations and dashboard                                         | Browser verifies the audit and maintenance pause workflow. Database tests verify permissions, query shape, retries and grouped counts.                                                                               |

Before permanent ingestion, validate the deployed Worker and Cron triggers,
including Queue delivery, retry, DLQ and recovery, with the target environment's
Hyperdrive, processor origin and invocation secret. Run a controlled R2 smoke
test on the target environment's shared bucket and confirm public delivery and
safe rollback. Verify provider and Groq credentials and an actual staff sign-in
in that environment. The browser suite and local Worker emulation use fixtures
for these external boundaries.
