FROM node:20-alpine AS base
WORKDIR /app
RUN corepack enable

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @gemlab/gemlabos build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/apps/gemlabos/.next ./apps/gemlabos/.next
COPY --from=build /app/apps/gemlabos/public ./apps/gemlabos/public
COPY --from=build /app/apps/gemlabos/package.json ./apps/gemlabos/package.json
COPY --from=build /app/apps/gemlabos/next.config.js ./apps/gemlabos/next.config.js
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/gemlabos/node_modules ./apps/gemlabos/node_modules
WORKDIR /app/apps/gemlabos
EXPOSE 3001
CMD ["node_modules/.bin/next", "start"]
