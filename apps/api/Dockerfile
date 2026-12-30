# syntax=docker/dockerfile:1
#
# GEM LABS API (NestJS + Prisma) - production image.
# Build context is the repository root (see docker-compose.prod.yml):
#   docker build -f apps/api/Dockerfile .
#
# No secret is ever a build argument or baked into a layer: every credential
# reaches the container at run time, from the environment.
#
# Node 22 (LTS, security-supported). Node 20 - what the original Dockerfile
# named - reached end-of-life in April 2026.
ARG NODE_VERSION=22

# ---------------------------------------------------------------------------
# base: Debian (glibc) rather than Alpine - the runtime needs Debian's
# Chromium package, and Prisma/argon2 ship glibc binaries.
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    npm_config_store_dir=/pnpm/store \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true \
    PRISMA_HIDE_UPDATE_MESSAGE=1 \
    CHECKPOINT_DISABLE=1 \
    PUPPETEER_SKIP_DOWNLOAD=1
# openssl: Prisma picks its engine binary by the system's OpenSSL version.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable
WORKDIR /repo

# ---------------------------------------------------------------------------
# build: full dependency tree (dev tools included), compile, then produce a
# production-only tree for the runtime stage.
# ---------------------------------------------------------------------------
FROM base AS build

# Manifests first, so the (slow) install layer is reused until a dependency
# actually changes. pnpm's version comes from package.json "packageManager".
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN --mount=type=cache,id=gemlab-pnpm-glibc,target=/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile --filter "@gemlab/api..."

COPY packages/shared packages/shared
COPY apps/api apps/api

# 1. Prisma client  2. the server (dist/)  3. the bootstrap command
#    (prisma/bootstrap.ts + prisma/seed.ts -> dist-prisma/).
# @gemlab/shared is consumed as TypeScript source everywhere else; plain
# `node` cannot load that, so it is compiled here, before its dependant,
# into a private node_modules next to the bootstrap command.
RUN pnpm --filter @gemlab/api prisma:generate \
 && pnpm --filter @gemlab/api build \
 && pnpm --filter @gemlab/api exec tsc -p tsconfig.prisma.json \
 && pnpm --filter @gemlab/shared exec tsc -p tsconfig.json --declaration false \
      --outDir /repo/apps/api/dist-prisma/node_modules/@gemlab/shared \
 && echo '{"name":"@gemlab/shared","version":"0.0.0","main":"index.js"}' \
      > /repo/apps/api/dist-prisma/node_modules/@gemlab/shared/package.json \
 && test -f apps/api/dist/main.js \
 && test -f apps/api/dist-prisma/bootstrap.js \
 && test -f apps/api/dist-prisma/node_modules/@gemlab/shared/index.js

# Production dependencies only (no jest/eslint/typescript/...), from the same
# frozen lockfile, as a self-contained directory; then generate the Prisma
# client into *that* tree (a fresh install has none).
RUN --mount=type=cache,id=gemlab-pnpm-glibc,target=/pnpm/store,sharing=locked \
    pnpm --filter @gemlab/api deploy --prod /out/api \
 && cd /out/api \
 && /repo/apps/api/node_modules/.bin/prisma generate --schema prisma/schema.prisma \
 && node -e "require('@prisma/client'); require('argon2'); require('sharp'); require('@hyzyla/pdfium')"

# The Prisma CLI is a devDependency, but the container runs
# `prisma migrate deploy` on every start - so it gets its own small tree,
# at exactly the version the project pins (and @prisma/client matches).
RUN set -eu; \
    PRISMA_VERSION="$(node -p "require('/repo/apps/api/package.json').devDependencies.prisma")"; \
    CLIENT_VERSION="$(node -p "require('/repo/apps/api/package.json').dependencies['@prisma/client']")"; \
    test "$PRISMA_VERSION" = "$CLIENT_VERSION" \
      || { echo "prisma ($PRISMA_VERSION) and @prisma/client ($CLIENT_VERSION) versions differ" >&2; exit 1; }; \
    npm install --prefix /out/prisma-cli --no-save --no-audit --no-fund "prisma@${PRISMA_VERSION}"; \
    node /out/prisma-cli/node_modules/prisma/build/index.js --version

# ---------------------------------------------------------------------------
# runtime
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime

# Headless Chromium + fonts: the Google Drive certificate backup renders
# PDFs in this container (docs/drive-backup.md). Liberation = metric-
# compatible Arial/Times/Courier; Noto core covers Latin, Sinhala, Tamil and
# most other scripts; colour emoji so nothing renders as an empty box.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      openssl ca-certificates \
      chromium \
      fonts-liberation fonts-noto-core fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/* \
 && chromium --version

ENV NODE_ENV=production \
    PORT=4000 \
    CHROMIUM_PATH=/usr/bin/chromium \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    PUPPETEER_SKIP_DOWNLOAD=1 \
    PRISMA_HIDE_UPDATE_MESSAGE=1 \
    CHECKPOINT_DISABLE=1

WORKDIR /app
COPY --from=build /out/api/node_modules ./node_modules
COPY --from=build /out/api/package.json ./package.json
COPY --from=build /out/api/dist ./dist
COPY --from=build /out/api/prisma ./prisma
COPY --from=build /repo/apps/api/dist-prisma ./dist-prisma
COPY --from=build /out/prisma-cli /opt/prisma-cli
COPY --chmod=0755 deploy/api/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
COPY --chmod=0755 deploy/api/gemlab-bootstrap /usr/local/bin/gemlab-bootstrap
COPY --chmod=0755 deploy/api/gemlab-pdf-check /usr/local/bin/gemlab-pdf-check

# Unprivileged user (uid 1000, ships with the base image). Nothing under
# /app is writable by it; Chromium and Prisma use /home/node and /tmp.
USER node
EXPOSE 4000

# Node is already in the image; no curl/wget needed.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

# Entrypoint: check configuration -> `prisma migrate deploy` -> sync
# reference data -> start. Any failure stops the container with a clear
# message instead of serving on a half-migrated database.
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/main.js"]
