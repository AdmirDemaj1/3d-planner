# Build from the repo root: docker build -f apps/api/Dockerfile .
FROM node:24.23.0-alpine3.23 AS base
RUN npm install -g pnpm@10.33.0 && apk add --no-cache libc6-compat
ENV CI=true TURBO_TELEMETRY_DISABLED=1
WORKDIR /repo

FROM base AS pruner
COPY . .
RUN pnpm dlx turbo@2.11.14 prune @homecraft/api --docker

FROM base AS builder
COPY --from=pruner /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@homecraft/api \
 && pnpm --filter @homecraft/api deploy --prod --legacy /prod/api

# One-shot job: applies Prisma migrations (needs the prisma CLI from devDependencies), then
# creates/promotes the admin from ADMIN_EMAIL / ADMIN_PASSWORD when they are set.
FROM builder AS migrator
WORKDIR /repo/apps/api
CMD ["sh", "-c", "pnpm prisma:deploy && node dist/scripts/create-admin.js"]

FROM node:24.23.0-alpine3.23 AS runner
ENV NODE_ENV=production
WORKDIR /app
COPY --from=builder --chown=node:node /prod/api/package.json ./package.json
COPY --from=builder --chown=node:node /prod/api/node_modules ./node_modules
COPY --from=builder --chown=node:node /repo/apps/api/dist ./dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --retries=6 CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "dist/main.js"]
