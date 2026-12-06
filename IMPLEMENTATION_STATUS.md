# Implementation status

_Last updated: 2026-12-06 · Plan: [`claude.md`](claude.md)_

| Sprint                                        | Status                                                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Sprint 0 — Foundations**                    | **Built and verified locally.** Two acceptance items need a GitHub repo and a staging target (see below). |
| Sprint 1 — Accounts, roles, vendor onboarding | Next                                                                                                      |
| Sprints 2–14                                  | Not started                                                                                               |

---

## Sprint 0 — what was built

### QA/DevOps track

- **Monorepo:** pnpm 10 + Turborepo, laid out as in plan section 3 (`apps/`, `services/`,
  `packages/`, `infra/`, `docs/`). Versions are pinned exactly in `package.json`,
  `pyproject.toml`, `.nvmrc` and the committed lockfiles.
- **Docker Compose** (`compose.yaml`, which includes `infra/docker-compose.yml`). One
  `docker compose up -d --build` starts:
  - PostgreSQL 18 + pgvector 0.8.7, Redis 8.8, Meilisearch 1.59, RustFS (S3)
  - one-shot `storage-init` (creates the `homecraft-assets` bucket) and `api-migrate`
    (applies Prisma migrations)
  - `ai`, `api` and `web`, built from their Dockerfiles, all with health checks and ordered
    with `depends_on`
- **Dockerfiles:** `apps/api` (turbo prune, multi-stage, non-root, separate `migrator` target),
  `apps/web` (Next standalone output, non-root) and `services/ai` (uv, non-root).
- **GitHub Actions** (`.github/workflows/ci.yml`):
  - `typescript`: format check, lint, typecheck, unit tests and build; fails if the OpenAPI
    client or the scene JSON Schema is stale
  - `e2e`: Playwright on desktop and mobile viewports
  - `python`: ruff, mypy (strict), pytest with warnings treated as errors
  - `images`: builds all images, boots the stack and calls every health endpoint
  - `deploy-staging`: placeholder, switched off by default
- **Observability:** Sentry in the API (loaded first; it is OpenTelemetry-based) and in the AI
  service. Both are off until `SENTRY_DSN` is set. Every response carries an `x-request-id`,
  which also appears in error bodies.

### BE track — `apps/api` (NestJS 12, ESM)

- Config module with **Zod-validated env**: the app refuses to boot with a missing or weak
  `AI_SERVICE_TOKEN`, a bad `DATABASE_URL`, and so on.
- **Prisma 7** with the `pg` driver adapter. The first migration enables `pgvector` and creates
  `platform_settings`, seeded with `fit.minWalkwayClearanceMm = 800` (rule 5: "default 800 mm,
  configurable").
- **Health:** `GET /health` (liveness) and `GET /health/ready`, which checks the database and
  the AI service's _authenticated_ ping, so a wrong token also shows as down. It returns 503
  when anything is down.
- **Global validation pipe:** whitelists fields, rejects unknown ones and returns per-field
  `VALIDATION_FAILED` details.
- **One error format** for every error:
  `{ statusCode, error: { code, message, details?, requestId } }`.
- Business routes are under `/v1`; health stays unversioned.
- **OpenAPI** docs at `/docs` (not in production). `pnpm openapi` writes
  `packages/api-client/openapi.json` and regenerates the typed client
  (`openapi-typescript` + `openapi-fetch`).
- `AiClientService`: the only path to Python, sending `Authorization: Bearer <service token>`
  (rule 3).

### BE track — `services/ai` (FastAPI)

- `GET /health` (public) and `GET /internal/ping`, protected by the shared service token, which
  is compared in constant time.
- Pydantic settings from the environment. The token must be at least 32 characters.
- `units.py` mirrors `packages/geometry` and is **tested against the same JSON fixtures**. It
  rounds half away from zero, like TypeScript, not with Python's banker's rounding.
- `evals/` holds the README describing the evaluation suites for Sprints 8, 10 and 11.

### FE track — `apps/web` (Next.js 16)

- Tailwind CSS 4 with shadcn/ui-style tokens. `packages/ui` provides `Button` (cva + Radix
  Slot) and `cn`. `components.json` is set up for the shadcn CLI.
- **next-intl, en + ar:** locale-prefixed URLs (`/en`, `/ar`); `/` redirects by
  `Accept-Language`. `<html lang dir>` is set per locale (Arabic is RTL). The locale switcher
  stays on the same page. Only logical CSS properties are used, so layouts flip correctly in RTL.
- **Layout shell:** header (brand, category mega-menu, "Design my home", language switcher,
  account and cart placeholders), footer, skip-to-content link.
- **Category mega-menu placeholder** with the 21 launch categories in English and Arabic. It is
  keyboard accessible (`aria-expanded`, Escape closes and returns focus). Placeholder category
  pages live at `/[locale]/c/[slug]`; unknown slugs return 404.
- **Route groups:** `(store)` (store shell), `(planner)` (full-screen shell), `(vendor)` and
  `(admin)` (side-bar portal shell).
- `GET /api/health` for load balancers and Playwright.

### 3D track — shared packages

- **`packages/scene-schema` v1:**
  - Zod schema for the section 4 contract: walls, openings, rooms, items, floors and scene;
    integer mm only; strict objects that reject unknown or misspelled keys
  - cross-reference rules: unique ids per floor, openings and items must point at existing
    walls, an opening must fit inside its wall's length and height, no zero-length walls,
    `rotY` in `[0, 360)`
  - **JSON Schema export** (draft 2020-12) written to `json-schema/scene.v1.schema.json` on
    build, for generating Pydantic models in Python
  - **Migration framework:** `migrateScene()` with a version registry; it rejects future,
    missing and skipped versions
- **`packages/geometry`:** `mmToM`, `mToMm` (always integer), cm, inch and ft-in conversions,
  `formatLength`, `formatAreaM2`, shoelace polygon area and perimeter, and `planToWorld`.
  `fixtures/*.json` are shared with Python. A 4.20 × 3.60 m room already shows **15.12 m²**
  (that is a Sprint 6 acceptance check).

### All — documentation

- ADRs in `docs/adr/`:
  - 0001: stack and pinned versions
  - 0002: Node 24, ESM, TypeScript 6
  - 0003: Vitest for API tests
  - 0004: RustFS instead of MinIO
  - 0005: coordinate system
  - 0006: observability baseline
- `CONTRIBUTING.md` (section 6 rules, definition of done, conventions), `README.md`,
  `docs/open-questions.md`.

---

## Verification (run on 2026-12-06)

| Check                                                                      | Result                                          |
| -------------------------------------------------------------------------- | ----------------------------------------------- |
| `pnpm turbo run lint typecheck test build` (7 packages)                    | ✅ 21/21 tasks                                  |
| `packages/geometry` unit tests                                             | ✅ 29 passed                                    |
| `packages/scene-schema` unit tests (incl. **section 4 example validates**) | ✅ 16 passed                                    |
| `apps/api` unit + e2e (Supertest)                                          | ✅ 12 passed                                    |
| `apps/web` unit tests (en/ar key parity, 21 categories)                    | ✅ 4 passed                                     |
| `apps/web` Playwright e2e (desktop + mobile)                               | ✅ 20 passed                                    |
| `services/ai` pytest (`-W error`), ruff, ruff format, mypy strict          | ✅ 22 passed, clean                             |
| `pnpm format:check`                                                        | ✅                                              |
| Regenerating the OpenAPI client and JSON Schema gives identical files      | ✅                                              |
| `docker compose up -d --build`                                             | ✅ 7 services healthy, 2 one-shot jobs exited 0 |
| `GET :4000/health/ready`                                                   | ✅ `database: up`, `ai: up`                     |
| `GET :8000/health`, `GET :3000/api/health`                                 | ✅                                              |
| `/` → `/en` redirect; `/ar` renders `<html lang="ar" dir="rtl">`           | ✅                                              |
| pgvector extension installed; `platform_settings` seeded                   | ✅ `vector 0.8.7`                               |
| `pnpm dev` (API in Nest watch mode on the host)                            | ✅ connects to the Dockerised DB and AI service |

### Sprint 0 acceptance criteria

| Criterion                                                 | Status                                                                                         |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `docker compose up` starts everything                     | ✅ (after `cp .env.example .env` and setting `AI_SERVICE_TOKEN`)                               |
| CI green on an empty PR                                   | ⏳ The workflow is written and every step passes locally, but there is no GitHub repo yet (Q2) |
| web, API and AI health endpoints reachable on **staging** | ⏳ Reachable locally; no staging environment exists yet (Q3)                                   |
| Scene schema validates the section 4 example              | ✅                                                                                             |

---

## Deviations from the plan (each has an ADR)

1. **Vitest instead of Jest** for API tests: NestJS 12 is ESM-only (ADR 0003).
2. **RustFS instead of MinIO** locally: MinIO's images are no longer published (ADR 0004).
3. **TypeScript 6.0.3, not 7.x**: the lint and Nest tooling don't support 7 yet (ADR 0002).
4. **Node 24 LTS** is required, because Node 20 is end-of-life (ADR 0002). Node 24.23.0 was
   installed on this machine through the existing nvm.

## Known gaps / follow-ups

- Web Sentry (`@sentry/nextjs`), an OTLP exporter and Prometheus metrics are deferred until
  the DSNs and the platform exist (ADR 0006).
- Pages render dynamically. Static generation per locale (`setRequestLocale` in every layout)
  can be tuned in Sprint 4 against the Lighthouse budget.
- Arabic strings are drafts and need native review (Q7).
- Local machine note: port 5432 is used by an SSH tunnel, so the local `.env` maps Postgres to
  **5433**. `.env.example` keeps 5432.
- Local machine note: an early compose run used the project name `3d-design`. Its unused Docker
  volumes (`3d-design_*`) can be removed with `docker volume rm` if wanted.

## Next: Sprint 1 — accounts, roles and vendor onboarding

Users, email + password auth, Google and Apple OAuth, JWT access and refresh with rotation,
RBAC guards (shopper / vendor_staff / vendor_admin / admin), vendor application flow with trade
licence upload, admin approve/reject, audit log, the matching UI, and Playwright tests for
every role's sign-in and forbidden routes.
