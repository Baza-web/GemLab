# syntax=docker/dockerfile:1
#
# GemlabOS staff app (Next.js) - production image.
# Build context is the repository root (see docker-compose.prod.yml):
#   docker build -f apps/gemlabos/Dockerfile --build-arg ... .
#
# NEXT_PUBLIC_* values are compiled into the JavaScript by `next build`
# (they are public by definition - they end up in every visitor's browser),
# so they are build arguments, and changing one means rebuilding the image.
# Never pass a secret as a build argument: none is needed here.
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-alpine AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    npm_config_store_dir=/pnpm/store \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NEXT_TELEMETRY_DISABLED=1
# libc6-compat: Next.js's native compiler (SWC) expects it on Alpine.
RUN apk add --no-cache libc6-compat && corepack enable
WORKDIR /repo

# ---------------------------------------------------------------------------
# build
# ---------------------------------------------------------------------------
FROM base AS build

# Manifests first, so the install layer is reused until a dependency changes.
# pnpm's version comes from package.json "packageManager".
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/gemlabos/package.json apps/gemlabos/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN --mount=type=cache,id=gemlab-pnpm-musl,target=/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile --filter "@gemlab/gemlabos..."

# @gemlab/shared is TypeScript source consumed directly by its dependants
# (no separate build output), so it only needs to be present before them.
COPY packages/shared packages/shared
COPY apps/gemlabos apps/gemlabos

# NEXT_PUBLIC_GEMLABOS_API_BASE_URL: the API as staff browsers reach it.
# NEXT_PUBLIC_SITE_URL: the public site - printed into every certificate's
#   QR code as <site>/verify/qr/<code>. A wrong value here means QR codes
#   that lead nowhere, so it is required.
ARG NEXT_PUBLIC_GEMLABOS_API_BASE_URL
ARG NEXT_PUBLIC_SITE_URL
# Fail the build - not the first visitor - if a required value is missing.
RUN test -n "$NEXT_PUBLIC_GEMLABOS_API_BASE_URL" || { echo "build arg NEXT_PUBLIC_GEMLABOS_API_BASE_URL is required (e.g. https://api.gemlab.example.com/api/v1)" >&2; exit 1; }; \
    test -n "$NEXT_PUBLIC_SITE_URL" || { echo "build arg NEXT_PUBLIC_SITE_URL is required (e.g. https://gemlab.example.com)" >&2; exit 1; }
ENV NEXT_OUTPUT=standalone \
    NEXT_PUBLIC_GEMLABOS_API_BASE_URL=$NEXT_PUBLIC_GEMLABOS_API_BASE_URL \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL

RUN pnpm --filter @gemlab/gemlabos build \
 && mkdir -p apps/gemlabos/public \
 && test -f apps/gemlabos/.next/standalone/apps/gemlabos/server.js

# ---------------------------------------------------------------------------
# runtime: the standalone server bundle only - no package manager, no
# node_modules install, no source.
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3001 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/gemlabos/.next/standalone ./
COPY --from=build /repo/apps/gemlabos/.next/static ./apps/gemlabos/.next/static
COPY --from=build /repo/apps/gemlabos/public ./apps/gemlabos/public
# Next.js writes its runtime cache here; everything else stays read-only
# to the unprivileged user.
RUN mkdir -p apps/gemlabos/.next/cache && chown -R node:node apps/gemlabos/.next/cache

USER node
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:3001/login" || exit 1

CMD ["node", "apps/gemlabos/server.js"]
