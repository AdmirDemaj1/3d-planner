# ADR 0003: Vitest + Supertest for API tests instead of Jest + Supertest

- Status: accepted
- Date: 2026-12-06
- Sprint: 0
- Differs from: plan section 6, testing strategy ("API: Jest + Supertest")

## Context

NestJS 12 is ESM-only (ADR 0002). Jest's ESM support still needs
`--experimental-vm-modules`, and ts-jest's ESM mode is fragile with decorator metadata, which
Nest's dependency injection needs. The rest of the monorepo already uses Vitest.

## Decision

API unit and e2e tests use **Vitest** with **unplugin-swc**, so decorator metadata is emitted
just as `tsc` emits it, plus **Supertest** for HTTP assertions. Testcontainers (Postgres) will be
added in Sprint 1, when the first database-backed modules land.

## Consequences

- There is one test runner for all TypeScript code: same assertion API, same watch mode, same
  CI output.
- Nest's own docs show Jest. Translating the examples is mechanical (`jest.fn` → `vi.fn`).
