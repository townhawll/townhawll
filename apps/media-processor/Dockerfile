# Build with the repository root as the context.
FROM node:24-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS workspace
RUN npm install --global pnpm@11.25.0
ENV CI=true HUSKY=0
# Preserve real workspace directories so Node 24 can strip TypeScript types
# from workspace exports and the generated Prisma client outside node_modules.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ ./packages/
COPY apps/media-processor/ ./apps/media-processor/
COPY certificates/prod-ca-2021.crt ./certificates/prod-ca-2021.crt

FROM workspace AS build
RUN pnpm --filter @townhawll/media-processor... install --frozen-lockfile
RUN pnpm --filter @townhawll/db generate \
    && pnpm --filter @townhawll/media-processor build

FROM workspace AS production-dependencies
# Sharp's optional native dependencies supply Linux Sharp and libvips.
RUN pnpm --filter @townhawll/media-processor... install --prod --frozen-lockfile --ignore-scripts

FROM base AS runtime
ENV NODE_ENV=production MEDIA_PROCESSOR_HOST=0.0.0.0
COPY --from=production-dependencies --chown=node:node /app/ /app/
COPY --from=build --chown=node:node /app/packages/db/generated/prisma/ /app/packages/db/generated/prisma/
COPY --from=build --chown=node:node /app/apps/media-processor/dist/ /app/apps/media-processor/dist/
WORKDIR /app/apps/media-processor
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
