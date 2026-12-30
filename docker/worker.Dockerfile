# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e

FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION=12.21.0
ENV CI=true
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app

# Dependency layer: changes only when the lockfile or workspace settings change.
FROM base AS fetch
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY vendor ./vendor
RUN pnpm fetch

FROM fetch AS build
COPY . .
RUN pnpm install --frozen-lockfile --offline --filter citizenrun --filter "@citizenrun/worker..."
RUN pnpm build:worker

FROM fetch AS prod-deps
COPY . .
# `pnpm fetch` put every package of the lockfile in node_modules; reinstalling into an empty one
# from the store keeps only this service's production dependencies (D-829).
RUN rm -rf node_modules && pnpm install --frozen-lockfile --offline --prod --filter @citizenrun/worker

# The classifier files of D-279, fetched at build time from the pinned manifest and checked by SHA-256.
FROM ${NODE_IMAGE} AS models
WORKDIR /app
COPY apps/worker/models/models.json apps/worker/models/models.json
COPY scripts/fetch-models.ts scripts/fetch-models.ts
RUN node scripts/fetch-models.ts --dest apps/worker/models

# The operating-system layer of the deployed image.
FROM ${NODE_IMAGE} AS system
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libjemalloc2 ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && ln -s /usr/lib/$(uname -m)-linux-gnu/libjemalloc.so.2 /usr/local/lib/libjemalloc.so.2 \
 && ffmpeg -version && ffprobe -version \
 && ffmpeg -hide_banner -filters | grep -q zscale
ENV LD_PRELOAD=/usr/local/lib/libjemalloc.so.2

# The media tests on the production ffmpeg and ONNX runtime. Never deployed.
FROM system AS media-test
ENV NODE_ENV=test CI=true
WORKDIR /app
COPY --from=build --chown=node:node /app ./
COPY --from=models --chown=node:node /app/apps/worker/models ./apps/worker/models
USER node
WORKDIR /app/apps/worker
CMD ["/app/node_modules/.bin/vitest", "run", "--config", "vitest.media.config.ts"]

# The deployed image. It stays the last stage, so a build without --target (Railway's) produces it.
FROM system AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/worker/node_modules ./apps/worker/node_modules
COPY --from=build /app/apps/worker/dist ./apps/worker/dist
COPY --from=build /app/packages/db/dist ./packages/db/dist
COPY --from=build /app/packages/db/migrations ./packages/db/migrations
COPY --from=build /app/packages/cards/assets/fonts ./packages/cards/assets/fonts
COPY --from=models /app/apps/worker/models ./apps/worker/models
USER node
CMD ["node", "--enable-source-maps", "apps/worker/dist/main.js"]
