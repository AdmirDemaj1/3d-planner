# HomeCraft

HomeCraft is a multi-vendor furniture and home marketplace. Shoppers design their home at true
scale in 2D and 3D, get AI room designs within budget, walk through the result, and buy every
item from one cart.

- Product plan and sprints: [`claude.md`](claude.md)
- What is built so far: [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md)
- How to contribute: [`CONTRIBUTING.md`](CONTRIBUTING.md)
- Decisions: [`docs/adr/`](docs/adr) · Open questions: [`docs/open-questions.md`](docs/open-questions.md)

## Quick start

Prerequisites: Node 24 (`nvm use`), pnpm 10, Docker, and uv (for the Python service).

```bash
cp .env.example .env          # then set AI_SERVICE_TOKEN and JWT_ACCESS_SECRET (openssl rand -hex 32)
docker compose up -d --build  # the whole stack: web, api, ai, Postgres, Redis, Meilisearch, S3
```

| Service                                  | URL                                                      |
| ---------------------------------------- | -------------------------------------------------------- |
| Web (storefront, planner, vendor, admin) | http://localhost:3000                                    |
| API liveness / readiness / OpenAPI docs  | http://localhost:4000/health · `/health/ready` · `/docs` |
| AI service (internal)                    | http://localhost:8000/health                             |
| Mailpit (every email sent locally)       | http://localhost:8025                                    |
| Meilisearch                              | http://localhost:7700                                    |
| S3 storage console (RustFS)              | http://localhost:9001                                    |

To develop with hot reload instead, run only the infrastructure in Docker
(`pnpm infra:up && pnpm db:migrate && pnpm dev`); see `CONTRIBUTING.md`.

## Repository layout

```
apps/web            Next.js 16: storefront, planner, tour, vendor portal, admin (en + ar)
apps/api            NestJS 12 modular monolith + Prisma 7 (PostgreSQL + pgvector)
apps/asset-worker   BullMQ worker: glTF validation, ±2% scale check, normalisation, meshopt + LODs
services/ai         Python FastAPI: agents, solver, embeddings
services/vision     Python: floor plan and room photo models (Sprint 8–9)
packages/scene-schema  Shared scene JSON contract (Zod + JSON Schema), units: mm
packages/geometry   Shared true-scale geometry; the only place units are converted
packages/jobs       Queue names and job contracts shared by the API and workers
packages/ui         Shared React components (shadcn/ui pattern)
packages/api-client Typed API client generated from OpenAPI
packages/config     Shared tsconfig presets
infra/              docker compose (k8s and terraform later)
docs/               ADRs, open questions
```
