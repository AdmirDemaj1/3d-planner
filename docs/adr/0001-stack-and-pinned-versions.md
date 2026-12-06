# ADR 0001: Adopt the section 2 stack and pin versions

- Status: accepted
- Date: 2026-12-06
- Sprint: 0

## Context

The plan (`claude.md`, section 2) chooses the stack and says to pin the latest stable or LTS
version of each tool at Sprint 0 and record it in the repo. Every later sprint builds on these
choices, so they are written down here. Changes need a new ADR (rule 7).

## Decision

We use the section 2 stack. ADRs 0002 to 0004 record where we differ from it. Versions are
pinned exactly (no `^`) in each `package.json` and `pyproject.toml`. The lockfiles
(`pnpm-lock.yaml`, `services/ai/uv.lock`) are committed.

| Area                   | Tool                                                | Pinned version                                             |
| ---------------------- | --------------------------------------------------- | ---------------------------------------------------------- |
| Runtime                | Node.js (LTS)                                       | 24.23.0 (`.nvmrc`)                                         |
| Package manager        | pnpm                                                | 10.33.0 (`packageManager`)                                 |
| Monorepo               | Turborepo                                           | 2.11.14                                                    |
| Language               | TypeScript                                          | 6.0.3 (see ADR 0002)                                       |
| Web                    | Next.js / React                                     | 16.5.0 / 19.3.1                                            |
| i18n                   | next-intl                                           | 4.16.3                                                     |
| Styling                | Tailwind CSS                                        | 4.3.5                                                      |
| UI primitives          | Radix Slot, cva, tailwind-merge (shadcn/ui pattern) | 1.5.1 / 0.7.1 / 3.7.3                                      |
| API                    | NestJS                                              | 12.6.3 (`@nestjs/swagger` 12.1.3, `@nestjs/config` 12.1.1) |
| ORM                    | Prisma (+ `@prisma/adapter-pg`)                     | 7.10.1                                                     |
| Validation             | Zod / class-validator                               | 4.6.7 / 0.15.1                                             |
| Unit tests (TS)        | Vitest                                              | 5.1.2 (see ADR 0003)                                       |
| e2e                    | Playwright                                          | 1.65.2                                                     |
| API client             | openapi-typescript / openapi-fetch                  | 7.13.0 / 0.17.0                                            |
| Errors and tracing     | Sentry (Node / Python)                              | 11.23.0 / 3.0.2                                            |
| Python                 | CPython / uv                                        | 3.13 / 0.13.7                                              |
| AI service             | FastAPI / Pydantic / Uvicorn                        | 0.165.2 / 2.14.4 / 0.55.0                                  |
| Python QA              | pytest / ruff / mypy                                | 9.2.0 / 0.17.6 / 2.4.1                                     |
| Database               | PostgreSQL + pgvector                               | 18 + 0.8.7 (`pgvector/pgvector:0.8.7-pg18-trixie`)         |
| Cache / queues         | Redis                                               | 8.8.5                                                      |
| Search                 | Meilisearch                                         | 1.59.0                                                     |
| Object storage (local) | RustFS                                              | 1.0.7 (see ADR 0004)                                       |

Not installed yet because their sprint has not started: Three.js / React Three Fiber / drei,
Rapier, Konva, Zustand, TanStack Query, BullMQ, Stripe, LangGraph, OR-Tools, glTF-Transform.
Each is pinned when its sprint adds it.

## Consequences

- Version bumps are deliberate PRs, so a changed dependency never arrives unnoticed.
- `prisma@latest` was a release candidate (8.0.0-rc) on 2026-12-06, so we pinned the latest
  stable, 7.10.1.
