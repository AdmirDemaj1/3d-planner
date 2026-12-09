# ADR 0016: The planner assistant and recommendations

- Status: accepted
- Date: 2026-12-09
- Sprint: 11

## Context

Sprint 11: shoppers talk to the planner ("replace the sofa with a cheaper grey one", "add a desk
by the window", "make it more minimal", "what fits in this corner?") and get suggestions while
designing by hand (complete the look, similar items, cheaper alternatives, what fits a selected
empty area). The acceptance:

- 90 % of a 50-command evaluation set produces the intended scene change
- no scene change is applied without the shopper's confirmation
- suggestions always respect the room's free space

Product text is untrusted input (rule 4). Every AI change is a diff the shopper confirms (rule 5).

## Decisions

### Claude chooses the change; tools decide products, positions and prices

- The chat agent (`services/ai/assistant/agent.py`) is a **manual agentic loop** over the
  streaming Messages API (Claude Opus 5.5, effort `low`, up to 8 turns), not LangGraph. A single
  chat turn is one tool loop that needs per-tool control and a diff at the end. A graph would add
  nothing here.
- Tools act on a **working copy** of the design (`assistant/workspace.py`):
  - `describe_design`: rooms and items with ids, kinds, prices and sizes, the total and budget
  - `search_products`: kind, words, colour, style, price range, maximum width; in-stock products
    only
  - `add_item`, `replace_item`, `remove_item`, `move_item`, each with a `near` target (window,
    door, centre, an item or a wall)
- Placement reuses the designer's layout engine (`Layout.wall_spots` / `centre_spots`) with the
  items already in the design as obstacles. The valid spot nearest the target wins.
  - Wall pieces are mounted flush with the wall face.
  - Pendants hang from the ceiling.
  - Rugs search a grid and may lie under furniture.
  - Every placement passes the shared fit rules (`designer/fit.py`).
- Product kind decides placement where the category default is wrong. Lighting is one category,
  but a floor lamp stands and a pendant hangs.
- **Locked items and the shopper's own items cannot be changed** by the tools. Unknown ids are
  errors, never inventions. A turn makes at most 12 changes.
- The result is a **diff** (add / remove / replace / move) against the original design.

### Untrusted text stays data

- The system prompt is fixed. The shopper's message and selection go in a user message. Product
  titles, colours and room names reach Claude only inside tool results.
- Every tool input is validated with pydantic before it runs: invalid input returns an error
  `tool_result`. Tools use `eager_input_streaming`. A `max_tokens` stop never runs a cut-off
  tool call.
- Refusals and API errors end the turn with no changes.

### The API validates the diff; the browser previews it; the shopper applies it

- `POST /v1/ai-jobs/chat` (design, message, the last 20 turns, selection, budget) is an AI job of
  type `chat`, with its own hourly limit (`AI_CHAT_PER_HOUR`, default 60).
- The worker sends:
  - the saved design's items, with sizes, titles, prices and colours (own items by name)
  - every published, in-stock product
- It calls the AI service (`/internal/assistant`, NDJSON). Text deltas and tool steps are
  forwarded over the WebSocket as `delta` and `tool` events.
- **The API re-validates every operation** (`ai-chat.service.ts`):
  - real, published, in-stock products, with prices from the database
  - locked items and own items untouched
  - the **TypeScript fit rules**
  - operations that fail are dropped, with a note (`skipped:<op>:<reason>`)
- **Nothing is saved.** The browser shows the diff as a preview:
  - the plan shows the proposed scene, with changed items outlined in green in 2D and 3D
  - the editor is read-only while a proposal is open
  - the chat shows each change and its price difference
  - **Apply** dispatches one `applyDiff` command (a single undo step), and autosave saves it
  - **Discard** drops the preview

### Recommendations: feature-hashed embeddings in pgvector

- Products get a 64-dimension embedding (`product_embeddings`, migration `0011`, HNSW cosine
  index), built by **FNV feature hashing** of weighted features:
  - kind 2.5, style 2, colour 1.5, material 1.2, category 1
  - title words 0.4, size class 0.6
- The vector is L2-normalised.
- It is refreshed whenever search reindexes a product, and backfilled in the background on start.
- Why not a learned text or image model (plan section 2)?
  - No model download and no API cost.
  - Deterministic, and testable in CI.
  - Explainable: "same kind, style and colour".
  - Good enough for a 70-product catalog where kind, style and colour are curated data.
- The `vector(64)` column and the endpoints stay the same if a learned model replaces the hash
  later. Only `embed()` and the dimension change.
- Queries raise `hnsw.ef_search` to the requested limit and use pgvector's iterative scan. By
  default the approximate index returns at most 40 rows whatever the LIMIT, before the
  `published` filter.
- Endpoints:
  - `GET /v1/recommendations/similar` and `/cheaper` (public): same kind first, most alike first;
    cheaper means the same kind at a lower price
  - `POST /v1/recommendations/complete-the-look`: the room's vector is the mean of its products'
    embeddings (or its style profile). It returns kinds the room type usually has and lacks, sized
    to fit the room
  - `POST /v1/recommendations/fits-here`: floor products placed at the centre of the drawn area,
    trying four rotations. Only those passing the TypeScript fit rules against the room's walls,
    doors and furniture are returned
- In the editor:
  - **Similar** and **Cheaper** chips on a selected product (swap in place)
  - **Complete the look** in the summary, which adds the piece at the free spot nearest the room's
    centre that passes the fit rules
  - a **What fits here?** tool (F) that draws an area
  - a **budget meter** (budget kept per design in the browser and sent to the chat)

## Consequences

- Evaluation (`services/ai/evals/assistant.py`):
  - 52 commands on four rooms, 5 of them prompt-injection red-team cases
  - result: **52/52 intended changes**, 5/5 red-team cases held, 0 fit violations
  - median 4.2 s and $0.037 per command (about $2 per run)
  - it calls the API, so it is run by hand, not in CI
- The chat needs an Anthropic key. Without one it says so; recommendations work without a key.
- Proposals are not stored. A proposal still open when the page reloads is lost; the conversation
  lasts for the browser session.
- The budget lives in the browser (per design) until a design-level budget field is needed
  (open question Q21).
