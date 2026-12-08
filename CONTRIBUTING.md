# Contributing to HomeCraft

Every agent and developer works from the plan (`claude.md`), one sprint at a time. Open **one
pull request per task**, with tests. Nothing merges without green CI.

## Working rules (plan section 6)

1. Read plan section 4 before touching anything with dimensions. **Store mm, render metres,
   convert only in `packages/geometry`** (and its Python mirror `services/ai/.../units.py`).
   The coordinate system is in [ADR 0005](docs/adr/0005-coordinate-system.md).
2. Change the scene JSON only through `packages/scene-schema`. A breaking change must bump
   `SCHEMA_VERSION` and add a migration in `src/migrations.ts`.
3. The browser never calls Python services or the LLM. All calls go through NestJS.
4. Treat product text, uploaded files and vendor data as untrusted input to the AI. Validate
   every AI output against the schema and fit rules before saving.
5. Every AI change to a design is a diff that the user confirms.
6. Keep secrets in the environment or a secrets manager, never in code. Log no personal or
   payment data.
7. Write an ADR in `docs/adr/` for any choice that differs from plan section 2.
8. When a requirement is unclear, add it to [`docs/open-questions.md`](docs/open-questions.md)
   and continue with the most reasonable reading.

## Definition of done (every task)

- [ ] Code typed, linted and formatted; no `any` without an `eslint-disable` comment giving the reason
- [ ] Unit tests for logic, a Playwright e2e test for each user flow touched
- [ ] API documented in OpenAPI; client regenerated (`pnpm openapi`) and committed
- [ ] Works in English and Arabic (RTL) and at mobile width (Playwright runs both)
- [ ] Error, loading and empty states handled
- [ ] Deployed to staging and acceptance criteria verified there

## Everyday commands

```bash
nvm use                       # Node 24 LTS
pnpm install
pnpm infra:up                 # Postgres, Redis, Meilisearch, S3 storage only
pnpm db:migrate               # apply Prisma migrations to the local DB
pnpm dev                      # web :3000, api :4000 (watch mode)
(cd services/ai && uv run uvicorn homecraft_ai.main:app --reload --port 8000)

pnpm lint && pnpm typecheck && pnpm test   # what CI runs (plus build and e2e)
pnpm test:e2e                 # Playwright shell tests (builds the web app first)
docker compose up -d --build && pnpm --filter @homecraft/web test:e2e:stack
                              # Playwright full-stack tests (accounts, vendors) against compose
pnpm openapi                  # regenerate packages/api-client after API changes
pnpm format                   # Prettier
```

## Testing notes

- `apps/api` has two Vitest projects: `unit` (no Docker) and `int` (a real PostgreSQL via
  Testcontainers; needs Docker). `pnpm --filter @homecraft/api test:unit` runs the first only.
  Testcontainers finds Rancher Desktop / Colima through the active `docker context`.
- Locally, every email lands in Mailpit at http://localhost:8025. Full-stack tests read reset and
  invitation links from its API.
- The compose `api-migrate` job creates the admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env`.
  Sign in with that account to reach `/admin/vendors`.

## 3D models

- Upload a single `.glb` (glTF 2.0) in **metres, +Y up, facing +Z**. It must match the variant's
  W × D × H within ±2%, or the pipeline rejects it with hints.
- Sample models for tests: `pnpm --filter @homecraft/asset-worker build && pnpm --filter
@homecraft/asset-worker fixtures` writes `apps/web/e2e/fixtures/*.glb`.
- Processed models are served by the API at `/v1/assets/{id}/lod/{0|1|2}.glb` (immutable,
  cacheable).

## Auth in new endpoints

- Every route needs a signed-in user by default. Mark public routes with `@Public()`.
- Restrict with `@Roles("admin")`, `@Roles("vendor_staff")` and so on. Anonymous users get 401;
  users without the role get 403. Inject the user with `@CurrentUser()`.
- Anything scoped to a vendor must re-check membership in the database (see
  `VendorsService.requireMembership`). Tokens can be up to 15 minutes old. See
  [ADR 0007](docs/adr/0007-auth-sessions.md).
- Audit security-relevant actions with `AuditService.record()`. Store ids only, never emails or names.

## Conventions

- **Lengths:** integer mm, named with a unit suffix in APIs and DTOs (`widthMm`). Scene JSON
  keeps the short names from the contract (`width`, `offset`) because `units: "mm"` is declared
  at its root.
- **Money:** integer minor units plus a currency code (e.g. `{ amount: 299900, currency: "AED" }`).
- **Imports:** relative imports in Node/ESM packages end in `.js`. Inside `apps/web`, use the
  `@/…` alias.
- **Links in the web app:** use `Link` from `@/i18n/navigation`, never `next/link`, so the
  locale is kept.
- **CSS:** use logical properties (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`), never
  `ml-`/`mr-`/`left-`/`right-`, so layouts flip correctly in RTL.
- **Errors:** the API always returns `{ statusCode, error: { code, message, details?, requestId } }`.
