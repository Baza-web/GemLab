# syntax=docker/dockerfile:1
#
# GEM LABS public site (Next.js): landing page + certificate verification - production image.
# Build context is the repository root (see docker-compose.prod.yml):
#   docker build -f apps/web/Dockerfile --build-arg ... .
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
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN --mount=type=cache,id=gemlab-pnpm-musl,target=/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile --filter "@gemlab/web..."

# @gemlab/shared is TypeScript source consumed directly by its dependants
# (no separate build output), so it only needs to be present before them.
COPY packages/shared packages/shared
COPY apps/web apps/web

# NEXT_PUBLIC_API_BASE_URL: the API as browsers reach it. The server-rendered
#   verification pages use API_INTERNAL_BASE_URL instead when it is set at
#   run time (not baked - see src/lib/verify-api.ts), and fall back to this.
# NEXT_PUBLIC_SITE_URL: this site's own public address (not read by the code
#   today; accepted so it is already wired when it is).
ARG NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_SITE_URL=
# Fail the build - not the first visitor - if a required value is missing.
RUN test -n "$NEXT_PUBLIC_API_BASE_URL" || { echo "build arg NEXT_PUBLIC_API_BASE_URL is required (e.g. https://api.gemlab.example.com/api/v1)" >&2; exit 1; }
ENV NEXT_OUTPUT=standalone \
    NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL

RUN pnpm --filter @gemlab/web build \
 && mkdir -p apps/web/public \
 && test -f apps/web/.next/standalone/apps/web/server.js

# ---------------------------------------------------------------------------
# runtime: the standalone server bundle only - no package manager, no
# node_modules install, no source.
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
# Next.js writes its runtime cache here; everything else stays read-only
# to the unprivileged user.
RUN mkdir -p apps/web/.next/cache && chown -R node:node apps/web/.next/cache

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:3000/" || exit 1

CMD ["node", "apps/web/server.js"]
