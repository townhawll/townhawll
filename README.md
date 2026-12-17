# TownHawll

TownHawll is an entertainment discovery and community platform for games,
movies, and shows.

The pnpm and Turborepo monorepo contains the public app, admin editorial tools,
background Workers and shared domain packages.

## Prerequisites

- Node.js 24.11 or newer
- pnpm 11.25.0
- Docker Desktop or Docker Engine with Compose

## Local development

Install dependencies and create the local environment file:

    pnpm install
    Copy-Item .env.example .env

The values in .env.example are development-only defaults. Start PostgreSQL and
Redis, apply migrations, generate Prisma Client, and verify the connection:

    pnpm infra:up
    pnpm db:migrate
    pnpm db:generate
    pnpm db:smoke

Create future development migrations with a concise description:

    pnpm --filter @townhawll/db db:migrate --name concise_change_name

Start both applications:

    pnpm dev

This starts web and admin only. Run `pnpm dev:workers` in a separate terminal
when developing background processing, after configuring the
[Worker's local services and secrets](apps/workers/README.md#development-and-tests).

PostgreSQL is permanent application state. Local Redis is intentionally
ephemeral and must only contain temporary caches, locks, limits, quotas, and
idempotency data.

Stop the containers while retaining PostgreSQL data:

    pnpm infra:down

Reset the local database through migrations, or remove all local infrastructure
data and containers:

    pnpm db:reset
    pnpm infra:reset

Both reset commands are destructive and are intended only for local development.
Prisma Studio is available with pnpm db:studio.

## First development owner

After creating and verifying a normal local user account, assign the first
development OWNER. Temporarily set `OWNER_BOOTSTRAP_ENABLED=true` in the local
`.env`, then run:

    pnpm staff:bootstrap-owner -- owner@example.com

Set `OWNER_BOOTSTRAP_ENABLED=false` again after the command completes. The
command runs only in development against a localhost PostgreSQL URL, requires an
existing verified active account, and is idempotent when rerun for the same
OWNER. It rejects a different email after the first OWNER exists. Additional
staff-role changes must go through future authorized staff-management
operations; there is no public staff signup route.

## Object storage

Development uses the local storage driver by default. Uploaded objects are kept
under `.tmp/storage/` and the web app serves them from a development-only route.
The directory is ignored by Git, so no Cloudflare account or storage credentials
are needed to upload an avatar locally.

Production must set `STORAGE_DRIVER=r2` and configure every `R2_*` variable
shown in `.env.example`. `R2_PUBLIC_URL` is the public bucket or custom media
origin. If the driver is omitted during development, complete R2 configuration
selects R2; otherwise TownHawll selects local storage. Partial R2 configuration
fails validation rather than silently using a different driver.

## Checks

    pnpm lint
    pnpm typecheck
    pnpm format:check
    pnpm build

Run `pnpm build` from the repository root. It loads the root `.env` when present
before Turborepo evaluates build inputs. Environment variables set by CI or the
hosting provider take precedence, so those environments can build with their
injected configuration alone.

Web and admin production builds use webpack to avoid a Turbopack PostCSS worker
crash observed on Windows. Development still uses the default Next.js bundler.

Use pnpm format to format supported repository files.

`pnpm install` also initializes Husky Git hooks. Before each commit, lint-staged
runs ESLint with fixes on staged JavaScript/TypeScript files from each
workspace, then Prettier on supported staged files using the existing
configurations. Unstaged changes in partially staged files are hidden during
checks and restored afterward; only the staged changes and successful fixes are
staged for the commit. Failures block the commit and restore the original state.

Run `pnpm lint:staged` to check the current staged changes manually. Hooks do
not run typechecks, tests, builds, or migrations; CI remains responsible for the
full checks. CI disables hook installation with `HUSKY=0`.
