# Implementation status

_Last updated: 2026-12-08 · Plan: [`claude.md`](claude.md)_

| Sprint                                            | Status                                                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Sprint 0 — Foundations                            | Built and verified locally. Code pushed to GitHub; staging target still open (Q3).                     |
| **Sprint 1 — Accounts, roles, vendor onboarding** | **Built and verified locally**, including all acceptance criteria. Branch `sprint-1/accounts-vendors`. |
| Sprint 2 — Catalog model and 3D asset pipeline    | Next                                                                                                   |
| Sprints 3–14                                      | Not started                                                                                            |

---

## Sprint 1 — what was built

### BE track (`apps/api`)

- **Data model** (migration `0002_accounts_vendors`): `users`, `oauth_accounts`, `refresh_tokens`,
  `password_reset_tokens`, `vendors`, `vendor_members`, `vendor_invitations`, `audit_logs`.
- **Auth** ([ADR 0007](docs/adr/0007-auth-sessions.md)):
  - email + password (Argon2id)
  - 15-minute JWT access tokens
  - rotating httpOnly refresh cookie with stolen-token detection (family revocation)
  - Origin check on cookie endpoints
  - password reset by email (single-use, 60 minutes, signs out all sessions)
  - Google and Apple sign-in by ID-token verification
  - per-IP rate limiting on credential endpoints
- **RBAC:** global `AuthGuard` (`@Public()` opt-out) and `RolesGuard` (`@Roles()`). Effective
  roles are shopper / vendor_staff / vendor_admin / admin; vendor roles apply only while the
  vendor is approved. Anonymous users get 401; wrong role gets 403.
- **Vendor application:** `POST /v1/vendor-applications` (multipart) with company details,
  country, licence number and expiry, payout country and phone.
  - The trade licence (PDF/PNG/JPEG, 10 MB max, type checked by magic bytes) is stored privately
    in S3.
  - Rejected applicants can re-apply.
- **Admin review:** `/v1/admin/vendors` queue (filter and pagination), detail, licence download
  (streamed, `no-store`), and approve / reject / suspend / reinstate with reasons and email
  notifications. Status changes are atomic, and an invalid transition returns 409.
- **Vendor portal:** `/v1/vendor` lists the vendor and its team. Vendor admins invite staff by
  email (7-day single-use link that must match the account's email) and can revoke invitations.
  Membership is re-checked in the database, so a **suspension takes effect immediately**.
- **Audit log** of security-relevant actions, with ids only and no personal data. Admins can read
  it at `GET /v1/admin/audit-logs`.
- **Email:** SMTP through nodemailer, with English and Arabic (RTL) templates. **Mailpit** catches
  all mail locally at :8025.
- **Admin seeding:** the compose `api-migrate` job creates or promotes `ADMIN_EMAIL`; the same
  script is `pnpm --filter @homecraft/api admin:create`.
- OpenAPI regenerated: 22 `/v1` endpoints in the typed client.

### FE track (`apps/web`)

- Session layer: access token in memory, refresh on load and before expiry, one retry after a
  refresh on 401, shared in-flight refresh. `RequireAuth` gates pages by role (the API is still
  the authority).
- Pages, all in English and Arabic:
  - sign in, sign up, forgot password, reset password
  - account (profile, email language, vendor application status)
  - three-step **vendor application wizard**
  - **vendor dashboard** (team, invite and revoke staff)
  - accept invitation
  - **admin review queue** (status tabs) and **detail page** (licence preview, approve/reject/suspend)
- Header account menu (sign in / account / vendor portal / admin console / sign out). The portal
  shells have navigation.
- Google and Apple buttons appear only when the API reports a client id.
- New shared UI: `Input`, `Select`, `Textarea`, `Field` (label, hint, error with aria), `Card`,
  `Alert`, `Badge`, `Spinner`.

### QA

- **API integration tests against a real PostgreSQL (Testcontainers)**: 34 tests covering
  - register, login, validation and duplicate emails
  - token rotation, the reuse race, and theft detection
  - CSRF origin check, logout, password reset and expired links
  - OAuth: create, link, unverified email, wrong audience, disabled provider
  - 401 vs 403 on every protected area, and forged role claims
  - licence type and field validation
  - approve, reject, re-apply, suspend and reinstate
  - invitation accept, wrong email, revoked, already a member; staff cannot manage the team
  - vendor isolation, and audit entries without personal data
- **Full-stack Playwright tests** (`pnpm --filter @homecraft/web test:e2e:stack`, against
  docker compose and Mailpit):
  - shopper sign-up, session survives reload, 403 in the UI and the API, sign-out
  - redirect to sign-in and back
  - password reset by email
  - **vendor applies → admin approves → vendor admin invites staff → staff accepts from the
    email and signs in to the portal**
  - Arabic RTL sign-in
- CI: the `images` job now boots the stack and runs the full-stack Playwright suite.

### Sprint 1 acceptance criteria

| Criterion                                                                                | Status                                                                 |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| A vendor applies, an admin approves, the vendor's staff can sign in to the vendor portal | ✅ Playwright full-stack test + integration tests                      |
| A shopper cannot reach vendor or admin routes (API returns 403)                          | ✅ Integration tests (every protected route) + Playwright (UI and API) |
| e2e tests for each role's sign-in and forbidden routes                                   | ✅ shopper, vendor admin, vendor staff, admin                          |

### Verification (2026-12-08)

| Check                                                                                  | Result         |
| -------------------------------------------------------------------------------------- | -------------- |
| `pnpm turbo run lint typecheck test build`                                             | ✅ 22/22 tasks |
| `apps/api` tests (unit + integration on real Postgres)                                 | ✅ 46 passed   |
| `apps/web` Playwright shell (desktop + mobile)                                         | ✅ 20 passed   |
| `apps/web` Playwright full stack (run twice against the same DB)                       | ✅ 5 passed    |
| OpenAPI client regenerates without drift                                               | ✅             |
| `docker compose up -d --build`: migrations applied, admin seeded, all services healthy | ✅             |

### Sprint 1 notes and follow-ups

- **OAuth** is implemented and tested with locally signed ID tokens, but has not run against real
  Google or Apple; that needs client ids (Q12).
- **Email verification** for password sign-ups is not in this sprint (Q13).
- One user belongs to one vendor (Q10).
- A new Turbo task, `db:generate`, runs `prisma generate` once before build, typecheck and test.
  Running it inside each script caused races when they ran in parallel.
- `react-hooks` ESLint rules added for the web app.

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

## Next: Sprint 2 — catalog model and 3D asset pipeline

- **BE:**
  - categories, seeding the 21 launch categories with en/ar names and placement rules
  - products and variants, with W/D/H in mm mandatory
  - media and style tags
  - signed upload URLs to S3
- **Asset worker** (BullMQ):
  - validate GLB/glTF, then measure its bounding box against the declared dimensions (±2%)
  - normalise origin and orientation
  - Draco/Meshopt + KTX2 compression, 2 LODs and a thumbnail; write the `Asset3D` report
- **FE:** a `<ProductViewer3D>` component with a W × D × H dimension overlay.
