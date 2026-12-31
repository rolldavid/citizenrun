# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.65.1-noble

FROM ${NODE_IMAGE} AS node

FROM ${PLAYWRIGHT_IMAGE} AS e2e
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && node --version
ARG PNPM_VERSION=12.21.0
ENV CI=true
RUN npm install -g pnpm@${PNPM_VERSION}
# scripts/e2e-stack.ts drops and creates the stack's database with psql, and its worker reads videos
# with ffmpeg and ffprobe. The Playwright image lacks all three.
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY vendor ./vendor
RUN pnpm fetch
# The classifier files of D-279 in their own layer, so a source change does not fetch them again.
COPY apps/worker/models/models.json apps/worker/models/models.json
COPY scripts/fetch-models.ts scripts/fetch-models.ts
RUN node scripts/fetch-models.ts --dest apps/worker/models
COPY . .
RUN pnpm install --frozen-lockfile --offline --filter citizenrun --filter "@citizenrun/api..." --filter "@citizenrun/worker..." --filter "@citizenrun/mobile..."
RUN pnpm build:web && pnpm build:services
CMD ["pnpm", "e2e:web"]
