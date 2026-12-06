# ADR 0002: Node 24 LTS, ESM everywhere, TypeScript 6 (not 7)

- Status: accepted
- Date: 2026-12-06
- Sprint: 0

## Context

- NestJS 12 ships as ES modules only (`"type": "module"`).
- Vitest 5 and Prisma 7 need Node ≥ 22.12 or 22.18. Node 20 has been end-of-life since April 2026.
- TypeScript 7.0 (the native Go port) is `latest` on npm. typescript-eslint 8.74 supports only
  `<6.1`, ts-jest only `<7`, and the Nest 12 CLI pins `~6.0.2`.

## Decision

1. **Node 24 LTS** (24.23.0) everywhere: `.nvmrc`, `engines`, Docker base images and CI.
2. **ESM in every TypeScript package** (`"type": "module"`, `module`/`moduleResolution: nodenext`).
   Relative imports use `.js` extensions, as Node ESM requires. Next.js code uses
   `moduleResolution: bundler` (`tsconfig.react.json`).
3. **TypeScript 6.0.3.** We move to 7.x once typescript-eslint and the Nest tooling support it.
4. TypeScript 6 changed some defaults, so the shared tsconfigs set `types: ["node"]` and
   `rootDir` explicitly.

## Consequences

- Shared packages (`geometry`, `scene-schema`, `api-client`) compile to ESM `dist/` and work
  unchanged in Next, Nest and Vitest. `packages/ui` ships as source and Next transpiles it
  (`transpilePackages`).
- Developers must run Node 24 (`nvm use`).
