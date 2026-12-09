# ADR 0015: The AI designer (agents, layout solver, validation)

- Status: accepted
- Date: 2026-12-09
- Sprint: 10

## Context

Sprint 10: "the AI furnishes a room with real, in-stock products that fit and stay within
budget". The acceptance is strict: across 20 test rooms, 100 % of designs have no collisions or
blocked doors, every item is in stock, the total is within the budget, and the median job time is
under 60 s. Language models are good at briefs and explanations, but they can't guarantee
geometry, stock or arithmetic.

## Decisions

### Claude shapes and explains; deterministic tools decide

The LangGraph graph lives in `services/ai/designer/graph.py`:

```
brief → plan → select → layout → critic ─┬─> explain → END
                 ↑                        │
                 └──── retry (≤ 2) ───────┘
```

- **Brief agent** (Claude, effort `low`, structured output):
  - turns the wizard answers and free-text notes into styles, colours, must-haves and things to
    avoid, using fixed vocabularies
  - the answers the shopper chose explicitly always win
  - the notes are passed as data (rule 4)
- **Planner** (`templates.py`): slots per room type and size, such as a bed with two nightstands,
  a sofa with a coffee table and rug, a dining group in large open living areas, and must-haves
  with their anchor.
- **Catalog agent** (`catalog.py`): the tools `search_products` (kind, in stock, fits the room) and
  `check_stock`.
  - Products are ranked by style match (tags and colours), with a price weight per tier.
  - A product's kind (sofa, nightstand…) comes from its title, category and size (`kinds.py`).
- **Budget optimiser**:
  - swaps to the cheapest alternatives that lose the least style until the tier's cap is met, then
    drops optional pieces
  - fills upwards towards the tier's target (premium may move one style step away)
- **Layout solver** (`layout.py`, OR-Tools CP-SAT):
  - pieces are placed as blocks: bed + nightstands, sofa + coffee table + side table, dining table +
    chairs, desk + chair, single pieces
  - candidate spots: against each wall (back to the wall, facing in) or on a grid
  - spots are filtered against walls, door swings, door walkways, the shopper's own items, and
    windows (for tall pieces)
  - one spot per block, with no two blocks or their front clearances overlapping, maximising
    priority and preferences (bed not on the door wall, desk at the window, wardrobe in a corner)
  - rugs, pendants and wall decor are placed afterwards, relative to their group
- **Critic**: if a required piece found no space, that product is excluded and the tier is
  retried, so a smaller alternative is picked.
- **Explain** (Claude): a rationale per proposal and a "why this item" reason per piece. Without a
  key, the reasons are templated.

Claude never chooses products, prices or positions. Without a key, the whole graph still runs
deterministically, and the guarantees are the same.

### Fit rules are shared, then checked twice

- `designer/fit.py` mirrors `packages/geometry` `checkFit` and passes the shared fixture
  (`fixtures/fit.json`, written by the TypeScript tests and covering every warning code).
- The designer drops anything the rules reject and then re-checks each proposal, raising an error
  if any problem remains.
- **The API checks again, with the TypeScript rules**, before saving anything. It also checks that
  products are real, published and in stock, takes **prices from the database**, and enforces the
  budget. Unknown products are removed; a proposal that fails is never saved.

### API and storage

- `POST /v1/ai-jobs/design` (design, room, brief, budget) creates a job, with the input stored in
  `ai_jobs.input` (migration `0010`).
- The worker builds the request:
  - the room polygon, walls and openings
  - **the items already in the room, which stay** (the shopper's own items and earlier products)
  - every published, in-stock product
- It calls the AI service (`/internal/design`, NDJSON progress, forwarded to the WebSocket).
- Each valid proposal is saved as a `Design` with status `ai_proposal` (`AI · Balanced`), so it
  can be previewed in 3D like any design.
- `POST /v1/ai-jobs/{id}/accept-design` (rule 5: the shopper confirms):
  - adds the chosen proposal's pieces to the design (optimistic revision check)
  - deletes the proposals
  - only once per job
- Cost (tokens and USD) is stored on the job. The per-user hourly limit (`AI_JOBS_PER_HOUR`)
  applies.

### Demo catalog

The local catalog only had test leftovers. `apps/api/src/catalog/demo-catalog.json` (70 products
across the kinds the designer uses, with styles, colours, materials, sizes, AED prices and stock,
two out of stock) is seeded on startup:

- off in tests, and when `SEED_DEMO_CATALOG=false`
- only missing products are created, so admin edits are never overwritten

The evaluation uses the same file.

## Evaluation

`services/ai/evals/designer.py` covers 20 rooms: living, bedroom, dining, office and kids rooms,
an L-shaped open plan, doors and windows on different walls, kept own items, and budgets from
AED 8,000 to 40,000. Results over 60 proposals:

| Metric                                     | Result         |
| ------------------------------------------ | -------------- |
| Proposals with collisions or blocked doors | **0**          |
| Proposals with items out of stock          | **0**          |
| Proposals over budget                      | **0**          |
| Proposals missing the room's main piece    | **0**          |
| Median / max job time (without the LLM)    | 0.24 s / 6.6 s |

CI runs it without Claude. With `--llm`, Claude adds two calls per job (brief and explanations).

## Consequences

- Variety is limited by the catalog: when nothing pricier matches the style, premium equals
  balanced, and the proposal says so (`same_as`).
- The solver works on axis-aligned room walls. Diagonal walls are left free of furniture.
- Style matching uses tags. Embeddings (pgvector) and "similar items" arrive with Sprint 11's
  recommendations.
