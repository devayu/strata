# syntax=docker/dockerfile:1

# -----------------------------------------------------------------------------
# Stage 1: Build @strata/shared, @strata/server, and @strata/web
# -----------------------------------------------------------------------------
FROM oven/bun:1-alpine AS builder

WORKDIR /app

ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1

# Copy workspace manifests first for dependency layer caching
COPY package.json bun.lock tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/server/package.json ./packages/server/package.json
COPY packages/web/package.json ./packages/web/package.json

RUN bun install

# Copy workspace source trees (excluding desktop) and build
COPY packages/shared ./packages/shared
COPY packages/server ./packages/server
COPY packages/web ./packages/web

RUN bun run build:shared \
 && bun run build:server \
 && bun run build:web

# -----------------------------------------------------------------------------
# Stage 2: Install production-only dependencies for the Node runtime
# -----------------------------------------------------------------------------
FROM oven/bun:1-alpine AS prod-deps

WORKDIR /app

ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1

COPY package.json bun.lock ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/server/package.json ./packages/server/package.json

RUN bun install --production \
 && mkdir -p packages/shared/node_modules packages/server/node_modules

# -----------------------------------------------------------------------------
# Stage 3: Slim Node 24 production image
# -----------------------------------------------------------------------------
FROM node:24-alpine AS runner

WORKDIR /app

RUN addgroup -S strata \
 && adduser -S -G strata strata \
 && mkdir -p /data \
 && chown -R strata:strata /app /data

COPY --from=prod-deps --chown=strata:strata /app/package.json ./package.json
COPY --from=prod-deps --chown=strata:strata /app/node_modules ./node_modules
COPY --from=prod-deps --chown=strata:strata /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=prod-deps --chown=strata:strata /app/packages/server/node_modules ./packages/server/node_modules

COPY --from=builder --chown=strata:strata /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=strata:strata /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=strata:strata /app/packages/server/package.json ./packages/server/package.json
COPY --from=builder --chown=strata:strata /app/packages/server/dist ./packages/server/dist
COPY --from=builder --chown=strata:strata /app/packages/web/dist ./packages/web/dist

ENV NODE_ENV=production \
    PORT=3456 \
    HOST=0.0.0.0 \
    STRATA_DATA_DIR=/data

USER strata

EXPOSE 3456

VOLUME ["/data"]

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3456) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "packages/server/dist/index.js"]
