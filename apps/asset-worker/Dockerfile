# Build from the repo root: docker build -f apps/asset-worker/Dockerfile .
FROM node:24.23.0-alpine3.23 AS base
RUN npm install -g pnpm@10.33.0 && apk add --no-cache libc6-compat
ENV CI=true TURBO_TELEMETRY_DISABLED=1
WORKDIR /repo

FROM base AS pruner
COPY . .
RUN pnpm dlx turbo@2.11.14 prune @homecraft/asset-worker --docker

FROM base AS builder
COPY --from=pruner /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@homecraft/asset-worker \
 && pnpm --filter @homecraft/asset-worker deploy --prod --legacy /prod/worker

FROM node:24.23.0-alpine3.23 AS runner
ENV NODE_ENV=production
WORKDIR /app
COPY --from=builder --chown=node:node /prod/worker/package.json ./package.json
COPY --from=builder --chown=node:node /prod/worker/node_modules ./node_modules
COPY --from=builder --chown=node:node /repo/apps/asset-worker/dist ./dist
USER node
CMD ["node", "dist/main.js"]
