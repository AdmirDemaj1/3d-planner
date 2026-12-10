# Implementation status

_Last updated: 2026-12-09 · Plan: [`claude.md`](claude.md)_

> **Scope (2026-12-08):** single house vendor; the admin manages the catalog. Staging/production
> and vendor login are deferred ([ADR 0008](docs/adr/0008-single-vendor-catalog-and-asset-pipeline.md)).
> **Online payments are deferred**: orders are paid on delivery behind a pluggable payment
> interface ([ADR 0010](docs/adr/0010-cart-orders-payments-deferred.md)).

| Sprint                                         | Status                                                                                                    |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Sprint 0 — Foundations                         | Done locally (deployment deferred).                                                                       |
| Sprint 1 — Accounts, roles, vendor onboarding  | Done. Vendor onboarding is parked under the single-vendor scope.                                          |
| Sprint 2 — Catalog model and 3D asset pipeline | Done. Branch `sprint-2/catalog-3d`.                                                                       |
| Sprint 3 — Vendor portal                       | Parked (single vendor). Its admin parts were folded into Sprint 4.                                        |
| Sprint 4 — Storefront and search               | Done. Branch `sprint-4/storefront-search`.                                                                |
| Sprint 5 — Cart, checkout, orders              | Done, with pay on delivery (online payments deferred). Branch `sprint-5/cart-orders`.                     |
| Sprint 6 — 2D floor plan editor, sample plans  | Done. Branch `sprint-6/planner-2d`.                                                                       |
| Sprint 7 — 3D view and furnishing              | Done. Branch `sprint-7/furnishing-3d`.                                                                    |
| Sprint 8 — Floor plan upload and recognition   | Done. Branch `sprint-8/plan-recognition`.                                                                 |
| Sprint 9 — Room photos, shoppers' own items    | Done. Branch `sprint-9/photos-own-items`.                                                                 |
| Sprint 10 — AI design agent                    | Done. Branch `sprint-10/ai-designer`.                                                                     |
| Sprint 11 — AI assistant, recommendations      | Done. Branch `sprint-11/assistant-recs`.                                                                  |
| Sprint 12 — Virtual tour                       | Done. Branch `sprint-12/virtual-tour`.                                                                    |
| **Sprint 13 — Realism, performance, sharing**  | **Done and verified locally** (realism sign-off by a person pending). Branch `sprint-13/realism-sharing`. |
| Sprint 14 — Hardening and launch               | Not started                                                                                               |

---

## Sprint 13 — what was built

([ADR 0019](docs/adr/0019-realism-history-sharing.md))

### 3D (`apps/web`)

- **Realism** in the planner's 3D view and the tour:
  - an image-based studio environment built in the browser (no HDR downloads), so PBR materials
    reflect believably
  - soft shadows
  - on the high preset, **ambient occlusion** (N8AO) and ACES filmic tone mapping
- **Quality presets** (low / medium / high), chosen by device and dropped to low when WebGL runs
  in software. Shoppers can change them in the 3D view and the tour.
- **Instancing** in the tour: identical boxes share one mesh, and clicks still open the right
  product.
- **PBR material standard** for product models: [docs/3d-model-guidelines.md](docs/3d-model-guidelines.md).
- The 3D view reports when it is ready (`data-ready`), for load-time measurement.

### BE (`apps/api`)

- **Design history** (migration `0012`):
  - snapshots on create, autosaves merged within 5 minutes, the AI design accepted
  - `GET /v1/designs/{id}/versions` and `/versions/{versionId}`
  - `POST …/restore` keeps the state before the restore in the history
  - the newest 50 entries are kept
- `POST /v1/designs/{id}/duplicate` copies a design in its home.
- `POST /v1/shared/{token}/copy` (signed in) copies a shared design into a new home (`source =
shared`), without the original owner's private item links.
- **Favourites**: `GET /v1/favourites` (store cards), `GET /v1/favourites/ids`,
  `PUT`/`DELETE /v1/favourites/{productId}`. Published products only.
- 4 new integration tests (141 API tests in total).

### FE (`apps/web`)

- **History** panel in the editor: list, read-only preview on the plan, restore (with
  confirmation). **Duplicate** button.
- Shared designs:
  - **Copy to my homes** (a signed-out visitor is asked to sign in)
  - **Open Graph image** (the plan from above at true scale, with the name and counts), title and
    description
- **Favourites**: a heart on product cards and pages; "Saved products" on the account page.
- English and Arabic strings.

### Sprint 13 acceptance criteria

| Criterion                                              | Status                                                                                                                                                                                                                                         |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A 3-room design loads in under 6 s on 4G               | ✅ A shared 6-room sample design with 24 products: 3D ready in **about 3.0 s** (2961–2995 ms over 3 runs). Fresh browser, 4G throttling (9 Mbps / 1.5 Mbps / 150 ms), production build. The demo catalog has no 3D models yet (boxes), see Q24 |
| Visual review signs off realism on 10 reference scenes | ⏳ Needs a person. `REFERENCE_SCENES=1 E2E_STACK=1 npx playwright test reference-scenes` renders 10 sample homes at high quality (3D view and tour) to `apps/web/reference-scenes/`                                                            |
| Shared links open without login                        | ✅ The e2e test opens the shared design and its tour in a fresh, signed-out browser; the Open Graph image is served as a PNG                                                                                                                   |

### Verification (2026-12-10)

| Check                                                   | Result                                                                                                                                                                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `lint`, `typecheck`, `test`        | ✅                                                                                                                                                                                                                                   |
| geometry / scene-schema / web unit / asset-worker / api | ✅ 67 / 18 / 52 / 13 / 141 passed                                                                                                                                                                                                    |
| Full-stack Playwright, **repeated 3×**                  | ✅ 95 / 99 (3 skipped). The failures: the Sprint 2 catalog test ×3 (an in-progress admin form change outside this sprint) and the Sprint 10 AI test once, during an API restart I did not trigger; that test passed 3 / 3 when rerun |

### Notes

- Server-side HD renders and AR quick look (both optional) are deferred (Q25).
- On the high preset the tone-mapping pass also tints the empty background slightly grey.

---

## Sprint 12 — what was built

([ADR 0017](docs/adr/0017-virtual-tour.md))

### 3D (`apps/web`)

- **Physics** (`src/tour/physics.ts`, Rapier in WebAssembly): the person is a 1.75 m × 50 cm
  capsule moved by Rapier's kinematic character controller, sliding along obstacles. Colliders
  come from the scene:
  - wall pieces: doorways open, the wall under a window solid
  - every item as an oriented box at its true size
  - rugs and pieces above head height are skipped
- Teleports go to the nearest free spot. The third-person camera stays in front of walls (ray
  cast).
- **Tour view** (`/planner/{designId}/tour`; shared links: `/s/{token}/tour`, no sign-in):
  - first-person camera at an adjustable eye height (1.20–1.95 m, default 1.60)
  - **third-person 1.75 m figure** with a walk cycle driven by speed
  - controls: WASD or the arrow keys, Q/E to turn, drag to look, Shift to run; on touch, a
    **virtual joystick** and drag to look
  - **doors swing or slide open** as the person approaches
  - **teleport buttons** per room and a **minimap** from the plan (click a room to go there)
- **Click an item** to open its product card: size, price, **Add to cart**, product link. Own
  items show "not for sale".
- **Day / evening / night** presets: a sun with shadows by day.
  - **Catalog lights emit light** (lighting category: pendants and lamps).
  - Rooms without a lamp get a ceiling light.
  - Window glass takes the sky colour.
- **Screenshot** (PNG download). On touch devices: no shadow maps or MSAA, and a lower pixel
  ratio. `?fps=1` shows the frame rate.
- **Start tour** in the editor (saves first) and on shared designs.
- The 3D view and the tour share the wall builder (`planner/wall-pieces.ts`) and the
  room and item meshes.
- English and Arabic strings.

### Fixes along the way

- With gravity, the capsule settled a few millimetres into the ground slab and the controller
  stalled on some frames. A home is one flat level, so the person now moves horizontally only.
- Night was pitch black in rooms without a catalog lamp; those rooms now get a ceiling light.

### Sprint 12 acceptance criteria

| Criterion                                                    | Status                                                                                                                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The person cannot pass through walls or furniture            | ✅ Unit tests (walls with sliding, window walls, a rotated sofa) and the e2e test: walking into a wall stops at its face minus the body radius; boxes stop the person       |
| Passes a 70 cm gap between furniture, blocked by a 40 cm gap | ✅ Unit tests (70 cm passes centred and off-centre; 40 cm blocked at the entrance) and the e2e test on the real page with the keyboard                                      |
| 30+ fps on a recent mid-range phone for a 3-room apartment   | ⚠️ Not measurable headless (software WebGL). Touch quality settings are in place and `?fps=1` shows the rate, so it needs a manual check on a phone, like Sprint 7's 60 fps |

### Verification (2026-12-09)

| Check                                                                         | Result                                                                                                                                           |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `lint`, `typecheck`, `test`                              | ✅                                                                                                                                               |
| Tour physics (Vitest, real Rapier)                                            | ✅ 9 passed                                                                                                                                      |
| geometry / scene-schema / web unit / api                                      | ✅ 67 / 18 / 52 / 137 passed                                                                                                                     |
| Web shell Playwright                                                          | ✅ 20 passed                                                                                                                                     |
| Full-stack Playwright (Sprints 1, 2, 4–12, with real Claude), **repeated 3×** | ✅ 87 / 90: every Sprint 1–12 test except the Sprint 2 catalog test, which fails on an in-progress admin product-form change outside this sprint |

### Notes

- One level only: stairs and multi-floor tours wait until the planner edits more than one floor.
  A rigged avatar model is optional (Q23).
- Demo products have no 3D models yet, so they show as boxes at their exact size, as in the
  planner.

---

## Sprint 11 — what was built

([ADR 0016](docs/adr/0016-assistant-and-recommendations.md))

### AI (`services/ai/assistant`)

- **Chat agent**: Claude with tools on a working copy of the design. It is a manual streaming
  loop, up to 8 turns. The tools:
  - `describe_design`
  - `search_products` (kind, words, colour, style, price, width; in stock only)
  - `add_item`, `replace_item`, `remove_item`, `move_item`, with a target: window, door, centre,
    an item or a wall
- **Positions come from the designer's layout engine** and pass the shared fit rules:
  - wall pieces are mounted on the wall and pendants hang from the ceiling
  - rugs may lie under furniture
  - floor lamps stand even though lighting is a ceiling category
- Locked items and own items are protected. Unknown ids are errors. At most 12 changes per turn.
- Tool inputs are validated (pydantic). Product text reaches Claude only as tool data. Refusals,
  cut-off tool calls and API errors change nothing.
- `POST /internal/assistant` streams NDJSON: text deltas, tool steps, then the reply and the diff.
- 18 new pytest tests (fake streaming client, injection, protection, placement); ruff and mypy
  (strict) pass.
- **`evals/assistant.py`**: 52 commands on four rooms, including 5 prompt-injection red-team
  cases:
  - instructions in a product title
  - instructions in a room name
  - a shopper asking to break the rules
  - fake "admin mode"
  - "do what the description says"

### BE (`apps/api`)

- **`POST /v1/ai-jobs/chat`**: an AI job of type `chat`, with its own hourly limit
  (`AI_CHAT_PER_HOUR`). Streamed text and tool steps are forwarded over the WebSocket.
- **The diff is validated before the shopper sees it**:
  - real, published, in-stock products, with prices from the database
  - locked items and own items untouched
  - the TypeScript fit rules
  - failing operations are dropped with a note
- **Nothing is saved by the AI.**
- **Recommendations** module: product embeddings in pgvector (migration `0011`, HNSW index),
  refreshed on every catalog change and backfilled on start. Endpoints:
  - `GET /v1/recommendations/similar` and `/cheaper`
  - `POST /v1/recommendations/complete-the-look` (kinds the room lacks, in its style, sized to
    fit)
  - `POST /v1/recommendations/fits-here` (only products that pass the fit rules in the drawn area)
- 3 new integration tests (137 API tests in total).

### FE (`apps/web`)

- **Assistant tab** in the editor:
  - chat with example prompts and streamed text
  - a list of changes with the price difference of each
  - **the proposed scene is previewed** on the plan and in 3D (changed items outlined in green;
    the editor is read-only meanwhile)
  - **Apply** (one undo step) or **Discard**
- **Similar / Cheaper** chips on a selected product, with Swap.
- **Complete the look** in the summary: adds each piece at a free spot that fits.
- **What fits here?** tool (F): drag over an empty area to see products that fit there, then Add.
- **Budget meter** in the summary (budget per design, also sent to the chat).
- English and Arabic strings.

### Fixes along the way

- pgvector's HNSW index returns at most `ef_search` rows (40) whatever the LIMIT. Queries now raise
  it to the limit and use the iterative scan.
- The planner chat selector returned a new array on every render, which looped. It now uses a
  stable empty list.

### Sprint 11 acceptance criteria

| Criterion                                                              | Status                                                                                                                                                                                     |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 90 % of a 50-command evaluation set produces the intended scene change | ✅ **52 / 52** (100 %) with real Claude, including 5 / 5 red-team cases; 0 fit violations; median 4.2 s and $0.037 per command                                                             |
| No scene change is applied without user confirmation                   | ✅ The API never saves chat changes (integration test). The e2e test checks the design is unchanged on the server while a proposal is open, saved after Apply, and unchanged after Discard |
| Suggestions always respect the room's free space                       | ✅ Fits-here and complete-the-look results pass the fit rules (integration tests: nothing returned over the door walkway or the sofa). The e2e test adds suggestions with no fit warnings  |

### Verification (2026-12-09)

| Check                                                                         | Result                       |
| ----------------------------------------------------------------------------- | ---------------------------- |
| `pnpm format:check`, `lint`, `typecheck`, `test`                              | ✅                           |
| `services/ai`: ruff, mypy, pytest                                             | ✅ 47 passed                 |
| Assistant evaluation (52 commands, real Claude)                               | ✅ 52 / 52, red team 5 / 5   |
| geometry / scene-schema / web unit / api                                      | ✅ 67 / 18 / 43 / 137 passed |
| Web shell Playwright                                                          | ✅ 20 passed                 |
| Full-stack Playwright (Sprints 1, 2, 4–11, with real Claude), **repeated 3×** | ✅ 87 / 87                   |

### Notes

- Chat proposals live in the browser session; a reload drops an open proposal (nothing was
  applied).
- The budget is per design in the browser (Q21). The embeddings are feature-hashed, not learned
  (Q22).

---

## Sprint 10 — what was built

([ADR 0015](docs/adr/0015-ai-designer.md))

### AI (`services/ai/designer`)

- **LangGraph Designer graph**: brief → plan → select → layout → critic (retry up to 2 times) →
  explain.
  - **Brief agent** (Claude, structured output, fixed vocabularies; notes treated as data).
  - **Planner**: slots per room type and size, with must-haves and their anchors.
  - **Catalog agent**: the tools `search_products` and `check_stock`, plus style matching.
  - **Budget optimiser**: three tiers inside the shopper's budget range.
  - **OR-Tools CP-SAT layout solver**: furniture placed as groups against walls or free-standing,
    clear of door swings, walkways, windows (tall pieces) and the shopper's own items.
  - **Critic**: retries with smaller pieces when a required one does not fit.
  - **Explain** (Claude): a rationale per proposal and a "why this item" reason per piece.
- `fit.py` mirrors `packages/geometry` `checkFit`, checked against a shared fixture that covers
  every warning code. Proposals are re-checked before they are returned.
- Without a key, everything runs deterministically with the same guarantees (templated reasons).
- `POST /internal/design` (NDJSON progress). 29 pytest tests; ruff and mypy (strict) pass.
- `evals/designer.py`: 20 rooms, CI-gated.

### BE (`apps/api`)

- **Demo catalog**: 70 products with styles, colours, materials, exact sizes, AED prices and
  stock, seeded on startup (off in tests). The evaluation uses the same file.
- `POST /v1/ai-jobs/design` (design, room, brief, budget), migration `0010` (job input). The
  worker sends:
  - the room polygon, walls and openings
  - **the items already in the room, which stay**
  - every published, in-stock product
- **Validation before saving**:
  - real, published products in stock
  - prices from the database, total within budget
  - the **TypeScript fit rules**
  - unknown items removed; failing proposals never saved
- Proposals are saved as designs with status `ai_proposal`, so they can be previewed in 3D.
- `POST /v1/ai-jobs/{id}/accept-design`:
  - adds the pieces to the shopper's design (revision check)
  - removes the proposals
  - works once per job
- Cost is stored per job; the per-user hourly limit applies.
- 2 new integration tests (134 API tests in total).

### FE (`apps/web`)

- **Design with AI** button in the editor opens `/planner/{designId}/ai`.
- **Wizard**: room, room use, styles, colours, must-haves and things to leave out (chips), budget
  range, notes.
- **Live progress** for each agent step.
- **Three proposals side by side in 3D** (the 3D view previews any scene, framed on the room).
  Each shows its price, rationale and an item list with **"why this item"**. A note appears when a
  higher tier has nothing different to offer.
- **Use this design**: confirm, then the pieces are added; you are back in the editor to change
  anything.
- English and Arabic strings.

### Sprint 10 acceptance criteria

| Criterion                                                                  | Status                                                                                                                     |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| For 20 test rooms, 100 % of AI designs have no collisions or blocked doors | ✅ 60 / 60 proposals clean (`evals/designer.py`, shared fit rules), and checked again by the API with the TypeScript rules |
| Every item is in stock                                                     | ✅ 0 proposals with stock problems (eval) + API check (integration test)                                                   |
| The total price is within the stated budget                                | ✅ 0 over budget (eval) + API recomputes totals from database prices (integration test)                                    |
| Median job time under 60 s                                                 | ✅ 0.24 s without the LLM; **15.4 s with Claude** in the local stack (2 calls, about $0.04 per job)                        |

### Verification (2026-12-09)

| Check                                                                         | Result                                                    |
| ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| `pnpm format:check`, `lint`, `typecheck`, `test`, `build`                     | ✅                                                        |
| `services/ai`: ruff, mypy, pytest                                             | ✅ 29 passed                                              |
| Designer evaluation (20 rooms)                                                | ✅ 0 collisions / stock / budget / missing-piece problems |
| geometry / scene-schema / web unit / api                                      | ✅ 67 / 18 / 43 / 134 passed                              |
| Web shell Playwright                                                          | ✅ 20 passed                                              |
| Full-stack Playwright (Sprints 1, 2, 4–10, with real Claude), **repeated 3×** | ✅ 81/81                                                  |

### Notes

- **Variety depends on the catalog.** With the demo catalog, a narrow style can leave premium
  equal to balanced; the UI says so.
- Product embeddings (pgvector) and "similar items" come with Sprint 11.

---

## Sprint 9 — what was built

([ADR 0014](docs/adr/0014-room-photos-and-own-items.md)). Added to the plan on 2026-12-09:
**shoppers' own items** (core capability 4a).

### Shoppers' own items ("My items")

- **Scene**: an item has exactly one of `variantId` (catalog) or `custom` (name, W × D × H mm,
  placement, colour, `ownItemId`). The change is additive, so `schemaVersion` stays 1.
- **API**:
  - migration `0008_own_items`
  - `/v1/my-items`: list, create, edit, delete, photo
  - private to the owner, at most 200 per shopper
  - own items are left out of the bill of materials
- **Planner**:
  - a "My items" tab: add an item, which is saved and placed in the design; drag or Place;
    optional photo; delete
  - own items are true-size blocks in 2D and 3D, in the shopper's colour, and count in the fit
    warnings
  - marked "not for sale", never priced, never added to the cart; the summary counts them
    separately

### AI / vision (`services/vision`)

- **Camera per photo** from vanishing points, about 0.2 s on CPU:
  - LSD line segments
  - RANSAC vertical vanishing point, with a check that rejects receding floor lines
  - a vectorised search over focal length and yaw
  - **Levenberg–Marquardt refinement over all three line families**
  - the EXIF focal length is used as a prior
- **Reconstruction**:
  - floor-corner taps are cast onto the floor; a ceiling tap fixes each photo's unit
  - photo k shows wall k (guided capture, turning clockwise)
  - low-confidence photos are dropped when a better one exists
  - one real measurement (a wall or the ceiling) sets the scale
  - the TypeScript mirror in `packages/geometry/photo-room.ts` is checked against the same
    fixture
- **Style profile** by Claude (when a key is set): summary, styles, colours, materials and
  existing items, with structured output and validation.
- `POST /internal/analyze-room-photos` (multipart, NDJSON progress).
- Synthetic room renderer and `evals/room_photos.py` (CI-gated).
- 26 pytest tests (18 new for photos). ruff and mypy (strict) pass.

### BE (`apps/api`)

- AI job type `room_reconstruction`:
  - `POST /v1/ai-jobs/room-photos` (1–6 photos, magic-byte check)
  - processed photos at `GET /v1/ai-jobs/{id}/photos/{n}`
  - the result is validated with zod
  - migration `0009` adds input and output key lists
- `POST /v1/ai-jobs/{id}/accept-room`:
  - taps and measurement are validated with zod
  - the room is rebuilt with the shared geometry
  - the result is a rectangular room with its type and **style profile**
  - **furniture to keep** is saved to My items and placed in the room
  - the home source is `photos`
- 5 new integration tests (132 API tests in total).

### FE (`apps/web`)

- `/planner/photos`: a capture guide (stand in a corner, photograph the opposite wall with both
  floor corners in view, turn right, same height, wide lens for long walls), then upload with
  previews.
- **Tap screen**:
  - floor corners and a ceiling corner on each photo, with undo
  - unusable and low-confidence photos are flagged
  - one measurement (any wall, or the ceiling height)
  - a **live room preview** (size, area, ceiling) computed with the same function the server uses
- **Style profile**: read from the photos when a key is set, otherwise filled in by the shopper;
  editable either way.
- **Furniture to keep**: one-click suggestions from Claude's list of existing items.
- "Start from photos of a room" entry in the new-home form. English and Arabic strings.

### Sprint 9 acceptance criteria

| Criterion                                                                                 | Status                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A rectangular room photographed from 4 corners reconstructs within ±5 % after calibration | ✅ 97.5 % of 40 rendered rooms (median error 0.4 %, worst 6.1 %); the e2e flow (real vision service, cameras estimated from the photos) lands within 5 % in the API, the preview and the editor. ⚠️ No real-photo test set yet (Q20) |
| The detected style profile is shown and editable                                          | ✅ read by Claude when a key is set (it ran in the local stack), editable fields, stored on the room (`rooms[].style`)                                                                                                               |
| The result opens in the planner                                                           | ✅ e2e: accept, then the editor (room, area, kept bed as the shopper's own item)                                                                                                                                                     |
| (Added) Shoppers can add their own items                                                  | ✅ API and e2e: a private library; placed at true size; never in the cart                                                                                                                                                            |

### Verification (2026-12-09)

| Check                                                                | Result                                       |
| -------------------------------------------------------------------- | -------------------------------------------- |
| `pnpm format:check`, `lint`, `typecheck`, `test`, `build`            | ✅                                           |
| `services/vision`: ruff, mypy, pytest                                | ✅ 26 passed                                 |
| Plan recognition evaluation (120 plans) / room evaluation (40 rooms) | ✅ walls 0.999 / 97.5 % of rooms within ±5 % |
| geometry / scene-schema / web unit                                   | ✅ 66 / 18 / 43 passed                       |
| `apps/api`                                                           | ✅ 132 passed                                |
| Web shell Playwright                                                 | ✅ 20 passed                                 |
| Full-stack Playwright (Sprints 1, 2, 4–9), **repeated 3×**           | ✅ 78/78                                     |

### Notes

- **An Anthropic key is now set in the local `.env`**, so the stack calls Claude for real:
  - On the Sprint 8 test plan, Claude read 5 dimensions, and the proposed scale was 7.7247 mm/px
    against a true 7.7250 (0.004 % error). That cost about $0.03 and took about 5 s per plan.
  - Room style reading costs about $0.02 per room.
  - Each full-stack test run therefore costs a few cents. The Sprint 8 test now accepts both
    setups: automatic scale (checked against the true area) or manual calibration.
- Windows, doors and furniture are not segmented from photos. Claude's list of existing items
  feeds "Furniture to keep", and openings are added in the editor.

---

## Sprint 8 — what was built

([ADR 0013](docs/adr/0013-plan-recognition.md))

### AI / vision (`services/vision`, new Python FastAPI service, CPU)

- `POST /internal/recognize-plan` (service token) takes PNG, JPEG or PDF bytes and streams
  NDJSON progress, then the result. Stages: preprocess, walls, rooms, reading_text, scale.
- **Preprocessing**: PDF page 1 to image, working size, deskew (±10°), crop. Returns the
  transform from uploaded pixels to processed pixels.
- **Walls** (OpenCV):
  - wall thickness and thin-line width estimated from the strokes; thin lines removed
  - horizontal and vertical walls separated; collinear pieces merged across door and window gaps
  - junctions snapped; dangling ends closed across a door next to a corner
  - door leaves dropped; diagonal walls found with low confidence
- **Openings**: windows (lines through the gap) and doors, with swing side and hinge read from
  the arc and leaf.
- **Rooms**: closed faces of the wall graph (shapely), the same rule as the editor.
- **Claude** (`claude-opus-5-5`, optional):
  - reads room labels (name, type, position) and dimension annotations (value in mm and the span
    measured), with structured output, effort `medium` and refusal fallbacks
  - the image is resized to the model's limits, so the coordinates it returns map back exactly
  - every value is validated
  - without `ANTHROPIC_API_KEY` the step is skipped, with a warning
- **Scale**: dimension spans are snapped to wall lines, then the median of the estimates is
  taken, with a confidence.
- **Synthetic labelled plans**, plus `evals/plan_recognition.py`: 120 plans with noise, rotation,
  JPEG artefacts, door leaves and arcs, windows, text, dimensions and furniture. CI fails below
  0.85 wall recall.
- 18 pytest tests (pipeline, deskew, vector PDF, door swings, Claude reader with a fake client,
  scale, endpoint and auth). ruff and mypy (strict) pass.

### Geometry and schema (`packages/geometry`, `packages/scene-schema`)

- `planFromPixels(recognized, { mmPerPx, excludeWallIds, ceilingHeight })` is the only place
  pixels become mm. It:
  - drops walls shorter than 10 cm
  - places openings inside their walls and drops overlaps
  - detects rooms from the walls, with names and types from the recognised labels
- Also `mmPerPxFromLine`, `isPlausibleScale` and `planSummary`. 6 new tests (63 geometry tests in
  total).
- Scenes get an optional `floors[].calibration` (`mmPerPx`, `source`, `referenceMm`). The change
  is additive, so `schemaVersion` stays 1.

### BE (`apps/api`)

- **Migration `0007_ai_jobs`**: `ai_jobs` with type, status, progress, stage, input and output
  storage keys, the validated result, error, attempts, LLM model, tokens, cost and the accepted
  home.
- **`ai-jobs` module**:
  - `POST /v1/ai-jobs/plan-recognition` (multipart, ≤ 20 MB, magic-byte check, private storage,
    `AI_JOBS_PER_HOUR` limit per user)
  - `GET /v1/ai-jobs/{id}` and `GET /v1/ai-jobs/{id}/image`, owner only
  - `POST /v1/ai-jobs/{id}/accept`: needs a calibration, builds the scene with `planFromPixels`,
    validates it, creates a home with source `upload`, and works once only
- **BullMQ worker** with 3 attempts, backoff and a per-attempt timeout. Bad input and invalid
  results fail at once.
- The **vision result is validated with zod** before it is stored (rule 4).
- **WebSocket `/v1/ws`**: auth with the access token, subscribe to your own jobs, receive live
  job snapshots. Other origins are rejected.
- 7 new integration tests (127 API tests in total). OpenAPI client regenerated.

### FE (`apps/web`)

- "Upload a floor plan" entry in the new-home form leads to `/planner/upload`.
- **Upload**: drop zone, client-side size and type checks, clear errors (including the rate
  limit).
- **Progress**: live from the WebSocket, with polling as a fallback. Stage labels; resumable with
  `?job=`.
- **Review**:
  - the processed image with an SVG overlay of the detected walls, doors, windows, rooms and
    dimensions read
  - **low-confidence elements in orange**; click a wall to remove it or bring it back
  - warnings explained in plain words
- **Calibration** (mandatory):
  - the scale read from the plan's dimensions, or **draw a line over a known length** and enter
    it
  - room areas, the total and the longest wall are shown for a sanity check
- **Accept and edit** creates the home and opens it in the 2D/3D editor.
- English and Arabic strings.

### Sprint 8 acceptance criteria

| Criterion                                             | Status                                                                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| ≥ 85 % of walls detected on the evaluation set        | ✅ 99.9 % wall recall, 99.8 % precision on 120 **synthetic** labelled plans (CI-gated). ⚠️ No real plans in the set yet (Q17)              |
| Every recognised plan is calibrated before furnishing | ✅ the accept endpoint requires a scale (integration test); the UI blocks accept until calibrated (e2e); the scene records the calibration |
| The user can fix any wrong wall in the editor         | ✅ remove walls in the review step (e2e), then the plan opens in the normal editor (e2e checks rooms and area there)                       |

### Verification (2026-12-09)

| Check                                                                                 | Result                                                                |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `pnpm format:check`, `lint`, `typecheck`, `test`, `build`                             | ✅                                                                    |
| `services/vision`: ruff, mypy (strict), pytest                                        | ✅ 18 passed                                                          |
| Plan recognition evaluation (120 synthetic plans)                                     | ✅ wall recall 0.999 · precision 0.998 · rooms 0.975 · openings 0.989 |
| `packages/geometry` / `scene-schema`                                                  | ✅ 63 / 16 passed                                                     |
| `apps/api` (unit + integration)                                                       | ✅ 127 passed (7 AI job tests, incl. WebSocket)                       |
| Web shell Playwright (desktop + mobile)                                               | ✅ 20 passed                                                          |
| Full-stack Playwright (Sprints 1, 2, 4–8, incl. real vision service), **repeated 3×** | ✅ 72/72                                                              |
| OpenAPI client regenerated                                                            | ✅                                                                    |

### Notes

- **No Anthropic key is configured on this machine**, so the full-stack run covers the path where
  the scale is set by hand. The Claude reader is tested with a fake client. Set
  `ANTHROPIC_API_KEY` in `.env` to enable automatic scale from dimension text.
- The evaluation set is synthetic; real plans are not measured yet (Q17).
- Uploads to Claude need a privacy decision (Q18).

---

## Sprint 7 — what was built

([ADR 0012](docs/adr/0012-furnishing-and-3d-view.md))

### 3D/geometry (`packages/geometry`, `packages/scene-schema`)

- **Fit checks** (`fit.ts`): the warnings are
  - item-to-wall and item-to-item overlap (rotated footprints, separating-axis test)
  - door swing arcs, and the 800 mm walkway in front of each door
  - ceiling height
  - wall items covering windows
  - items outside every room

  Also distances to walls, wall mounting, and footprint area.

- Fixed the door swing side: "in" doors now open into the room.
- Walls have an optional `material`. The change is additive, so `schemaVersion` stays 1.
- 57 geometry tests (11 new).

### BE (`apps/api`)

- `GET /v1/products/variants?ids=`: what the planner needs for each variant (size, placement
  rule, price, stock, model LOD URLs). Published products only.
- `GET /v1/designs/:id/bom`: the bill of materials, with **live** price and stock, a status per
  line, a per-vendor breakdown, and the subtotal of the lines that can be bought.
- **Share links**:
  - `POST` and `DELETE /v1/designs/:id/share` turn a link on and off
  - public `GET /v1/shared/:token`
  - migration `0006_design_share` adds the unique `share_token` column
- 4 new integration tests (120 API tests in total). OpenAPI client regenerated.

### FE (`apps/web`)

- **3D view** generated from the plan:
  - walls with door and window cut-outs, floors with their materials, ceilings
  - soft lighting and shadows; orbit controls
  - a **cutaway**: walls between the camera and the room drop to 30 cm
- **2D / split / 3D** view switch. Both views edit the same store, so they always agree.
- **Furnishing**:
  - from the product panel, drag a product onto either view, or press **Add** to place it in the
    selected room
  - placement rules by category (floor / wall / ceiling / on-surface)
  - snapping flush to walls and edge-to-edge to items (Alt turns snapping off)
  - drag items in 2D and 3D
  - rotate in 15° steps (buttons, R / Shift+R) or by typing an angle
  - lock, delete, and **swap the variant in place**
  - all of it can be undone
- **Live warnings**: in 2D, items with a problem get an orange outline, and the selected item's
  properties list its warnings. **Distance-to-wall labels** show while dragging.
- **Measuring tool (M)** in both views. In 2D it snaps to corners, walls and item corners; in 3D
  it snaps to item bounding-box corners.
- **Product panel**: search, a category filter and a **"Fits in this room"** filter.
- **Floor material** per room, and **wall finish** per wall or for all of a room's walls.
- **Design summary**: live total, line items, per-vendor breakdown, stock and fit warnings.
  - **Add whole design to cart** saves first, then adds the lines that are in stock, using live
    prices.
  - **Share link**: copy it, or stop sharing.
- **Read-only shared page** `/{locale}/s/{token}`: no login. Visitors can view, orbit, measure
  and see the summary.
- English and Arabic strings for everything new.

### Sprint 7 acceptance criteria

| Criterion                                                                   | Status                                                                                                                                |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| A 200 cm sofa measures exactly 200 cm with the measuring tool in both views | ✅ e2e measures the seeded 2000 mm sofa with the 2D tool and, through the live 3D camera, with the 3D tool: "200 cm" in both          |
| An item overlapping a wall or blocking a door swing shows a warning         | ✅ geometry unit tests + e2e ("Overlaps a wall", "Blocks a door swing", summary "2 items need attention")                             |
| A 12-item design goes to the cart in one click with correct totals          | ✅ e2e: 12 items from 4 products → one click → 4 cart lines, subtotal AED 5,250.00 (equal to the design total)                        |
| 60 fps on a mid-range laptop with 50 items                                  | ⚠️ e2e renders 50 items and the FPS probe reports frames; 60 fps must be checked by hand on real hardware (headless uses software GL) |

### Verification (2026-12-08)

| Check                                                                | Result                                |
| -------------------------------------------------------------------- | ------------------------------------- |
| `pnpm format:check`, `lint`, `typecheck`, `test`, `build`            | ✅                                    |
| `packages/geometry` / `scene-schema`                                 | ✅ 57 / 16 passed                     |
| `apps/api` (unit + integration)                                      | ✅ 120 passed                         |
| `apps/web` unit                                                      | ✅ 41 passed (8 new furnishing tests) |
| Web shell Playwright (desktop + mobile)                              | ✅ 20 passed                          |
| Full-stack Playwright (Sprints 1, 2, 4, 5, 6 and 7), **repeated 3×** | ✅ 66/66                              |
| OpenAPI client regenerated                                           | ✅                                    |

### Notes

- The shell test for the locale switcher now uses `/cart`, because `/planner` has required
  sign-in since Sprint 6.
- To check the frame rate by hand, open a design with `?fps=1`; the 3D view shows it in a corner.

---

## Sprint 6 — what was built

([ADR 0011](docs/adr/0011-plan-editor.md))

### 3D/geometry (`packages/geometry`)

- **Room detection from the wall graph**: walls split at T-junctions and crossings, dangling
  walls pruned, faces traced. Also polygon centroid, point-in-polygon, and keeping room metadata
  across edits.
- **Openings on walls**: projection onto a wall, placement inside it with margins, overlap
  checks, door swing arcs, wall outlines, and resizing a wall by length.
- **Snapping**: 0/45/90° angles, nearby points, grid.
- 46 unit tests, including the 4.20 × 3.60 m acceptance room, L-shaped rooms, shared walls,
  4-room grids and crossing walls.

### BE (`apps/api`)

- **Migration `0005_planner`**: `homes`, `designs` (scene JSON, `revision`, `schemaVersion`,
  status) and `sample_plans`.
- **Homes:** list, create (blank or **copied from a sample**), rename, delete. Others' homes and
  designs → 404.
- **Designs:** get, rename, **save the scene with `baseRevision`** (409 `REVISION_CONFLICT`).
  Every save is **validated by `packages/scene-schema`** (400 `SCENE_INVALID` with paths). JSON
  body limit raised to 2 MB.
- **Sample plans:** a public library and an **admin editor** (create, rename, publish, reorder,
  save the plan, delete).
  - **17 samples seeded on startup**: 2 studios, 2 one-bedrooms, 3 two-bedrooms, 3
    three-bedrooms, 2 villa floors, 2 offices and 3 single rooms. They are built from room
    rectangles by a plan builder that uses the same geometry as the editor, and admin edits are
    never overwritten.

### FE (`apps/web`)

- **Planner home** (`/planner`): my homes with SVG plan previews, area and room count; **new
  home** from a blank plan or the **sample gallery** grouped by type.
- **2D editor** (`/planner/{designId}`, Konva):
  - tools: select (V), wall chain (W), rectangle room (R), door (D), window (N)
  - **snapping** (corners, 0/45/90°, 10 mm)
  - **typed wall lengths** while drawing, plus editable wall length and thickness
  - doors (swing direction) and windows (sill height); ceiling height
  - live **dimension labels** on every wall, room labels with **areas**, a cm/inch grid that
    adapts to zoom, pan and zoom, fit
  - drag corners; Delete key
  - **undo/redo** with buttons and Ctrl/⌘+Z, Shift+Z and Y
  - room list with areas and total; room name and type
  - **autosave** with a status indicator, conflict banner and leave-page warning
- **Admin sample plans** (`/admin/samples`): previews, publish/unpublish, create, and **edit in
  the same editor**.

### Sprint 6 acceptance criteria

| Criterion                                              | Status                                                                                                               |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Drawing a 4.20 × 3.60 m room shows 15.12 m²            | ✅ geometry + command unit tests; **e2e draws it with the wall tool and typed lengths on the real canvas**           |
| A sample plan can be copied into "My homes" and edited | ✅ API integration test (copy equals sample; edits do not change the sample) + e2e (copy, rename a room, reload)     |
| Reload restores the exact plan                         | ✅ integration test (saved scene equals reloaded) + e2e (reload after autosave)                                      |
| Undo/redo works for every action                       | ✅ unit test per command type (undo restores the exact previous scene, redo re-applies) + e2e (buttons and keyboard) |

### Verification (2026-12-08)

| Check                                                             | Result                                                              |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| `pnpm turbo run lint typecheck test build`                        | ✅ 29/29 tasks                                                      |
| `packages/geometry`                                               | ✅ 46 passed                                                        |
| `apps/api` (unit + integration)                                   | ✅ 116 passed (20 plan-builder/sample tests, 9 homes/designs tests) |
| `apps/web` unit                                                   | ✅ 33 passed (20 planner command/undo tests)                        |
| Web shell Playwright                                              | ✅ 20 passed                                                        |
| Full-stack Playwright (Sprints 1, 2, 4, 5 and 6), **repeated 3×** | ✅ 54/54                                                            |
| OpenAPI client regenerates without drift                          | ✅                                                                  |

### Notes

- Room areas are measured to wall centrelines; this is what the plan's acceptance check expects.
- The editor edits the first floor; the scene already supports several floors.
- While building the e2e test I found that typed lengths needed the canvas to have keyboard
  focus. Typing now works anywhere while drawing.

---

## Sprint 5 — what was built

### BE (`apps/api`)

- **Migration `0004_cart_orders`:** `carts`, `cart_items`, `orders`, `order_items` (snapshots,
  with `vendorId` kept), `order_events` (timeline), and the order-number sequence. Database CHECKs:
  - quantity 1–99
  - each cart has exactly one owner
  - line total = price × quantity
  - total = subtotal + delivery fee

  Delivery-fee settings: AED 99, free from AED 2,000.

- **Cart** (`/v1/cart`), for guests (httpOnly cookie) and users (bearer):
  - add, add many (for "design to cart"), set quantity, remove, clear
  - **guest cart merged on sign-in**
  - live prices and stock with per-line issues (`price_changed`, `insufficient_stock`,
    `out_of_stock`, `unpublished`) and `canCheckout`
  - Origin check on cookie mutations
- **Checkout** (`POST /v1/checkout`, signed-in):
  - **`Idempotency-Key`** required; retries return the same order
  - **`expectedTotalMinor` guard** (409 `PRICE_CHANGED`)
  - **atomic stock reservation** per line (409 `OUT_OF_STOCK`; never sells the last unit twice)
  - UAE address by emirate
  - payment through the `PaymentProvider` interface; only **pay on delivery** today
  - confirmation email; the search index is updated for stock
- **Orders:**
  - shoppers list their orders, view them (others' orders → 404) and cancel while `placed`
    (restores stock)
  - admin list, filter and detail (with the customer); status
    `placed → confirmed → shipped (tracking) → delivered` (paid on delivery) or `cancelled`
    (reason required, stock restored); record a refund
  - every change is timelined, audited and emailed (English or Arabic)

### FE (`apps/web`)

- **Header cart button** with an item count. It reloads when the signed-in user changes, which
  merges a guest cart.
- **Product page:** quantity picker and **Add to cart**, with "only N available" feedback.
- **Cart page:** lines with image, size and price; quantity steppers; remove; issue messages;
  subtotal; delivery fee with a "add AED X more for free delivery" hint; total; checkout blocked
  while lines need attention.
- **Checkout page** (sign-in required, with a return path):
  - UAE address form (emirates in English and Arabic)
  - pay on delivery, with an "online payment coming soon" note
  - order summary
  - **one idempotency key per attempt**; recovers from PRICE_CHANGED / OUT_OF_STOCK by reloading
    the cart
- **Orders:** list and detail with a status badge, payment status, items with dimensions, delivery
  address, tracking number and **timeline**, plus cancel.
- **Admin orders:** list with status tabs, and detail with confirm, ship (tracking), deliver,
  cancel (reason) and refund.
- Orders links in the account page and the account menu; `robots.txt` excludes cart, checkout and
  orders.

### Sprint 5 acceptance (adapted to the single-vendor, pay-on-delivery scope)

| Plan criterion                                                                      | Status                                                                                                                                              |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| One checkout creates 1 payment and N vendor orders; each vendor sees only its order | ⏸ Parked: single vendor (ADR 0008). Order items keep `vendorId` for a later split.                                                                  |
| Platform fee and vendor payouts reconcile to the cent                               | ⏸ Parked: no online payments (ADR 0010). Integer minor units throughout, and DB CHECKs enforce line total = price × qty and total = subtotal + fee. |
| Payment test-mode e2e, webhook replay tests                                         | ⏸ Deferred with online payments. Checkout idempotency (replayed key → same order) is tested.                                                        |
| Stock race-condition tests                                                          | ✅ Integration test: two concurrent checkouts for the last unit → one 201, one 409, stock 0.                                                        |
| Cart for guests and signed-in users, merge on login                                 | ✅ Integration tests and full-stack e2e                                                                                                             |
| Order status workflow, refunds, email notifications                                 | ✅ Integration tests and full-stack e2e (Mailpit)                                                                                                   |

### Verification (2026-12-08)

| Check                                                          | Result                                          |
| -------------------------------------------------------------- | ----------------------------------------------- |
| `pnpm turbo run lint typecheck test build`                     | ✅ 29/29 tasks                                  |
| `apps/api` (unit + integration on real Postgres + Meilisearch) | ✅ 87 passed (17 new cart/checkout/order tests) |
| `apps/web` unit / shell Playwright                             | ✅ 13 / 20 passed                               |
| Full-stack Playwright (Sprints 1, 2, 4 and 5), **repeated 3×** | ✅ 45/45                                        |
| OpenAPI client regenerates without drift                       | ✅                                              |

---

## Sprint 4 — what was built

### BE (`apps/api`)

- **Search** ([ADR 0009](docs/adr/0009-product-search.md)): Meilisearch index with **one document
  per variant** of published products, collapsed per product with `distinct`. The combined
  size + price filter therefore holds for a single real variant.
  - Re-indexing runs after every catalog change; unpublishing removes the product.
  - The index is created and configured on startup, and rebuilt if empty.
  - `POST /v1/admin/search/reindex` rebuilds it on demand.
- **Public storefront API** (with `Cache-Control: public, max-age=60, stale-while-revalidate=300`):
  - `GET /v1/products`: text search (typo tolerant, English and Arabic); filters for category,
    price, W/D/H mm ranges, colours, materials, styles, in stock and has 3D; sort by relevance,
    price or newest; pagination; facets with counts; price and width ranges
  - `GET /v1/products/suggest`: search-as-you-type
  - `GET /v1/products/{slug}`: published products only, without internal asset reports
  - `GET /v1/products/sitemap`
- **Category management** (folded in from Sprint 3):
  - add (the slug cannot change later), rename, change the placement rule
  - reorder: the request must include every category exactly once
  - delete only when the category is empty (409 otherwise)

### FE (`apps/web`)

- **Home page:** hero, category grid and "New in", all server-rendered.
- **Header:** the category mega-menu now reads **from the API** (falling back to the launch list
  if the API is down), plus a **search box with suggestions** (ARIA combobox, keyboard
  navigation).
- **Category and search pages:** server-rendered listing with a filter panel. Filters cover price
  (AED) and width, depth and height (cm), plus availability, colour, material and style with
  counts, and sorting and pagination. All filter state lives in the URL, which stays shareable;
  the web converts cm/AED to mm/fils in one tested module.
- **Product page:**
  - variant picker (updates price, stock, dimensions and the 3D view)
  - **dimensions table with a cm/inch toggle**
  - 3D viewer with the W/D/H overlay, and a gallery
  - "Add to cart" and "Add to my design" placeholders (Sprints 5 and 7)
- **SEO:** per-page metadata, canonical and **hreflang** links, Open Graph, **schema.org Product
  JSON-LD**, `sitemap.xml` (home, categories and products in both languages) and `robots.txt`
  (private areas disallowed). Search pages are `noindex`.
- **Admin:** a categories page (add, rename, placement, move up/down, delete).

### Fixes along the way

Found by repeating the full-stack suite:

- **Refresh-token rotation overlap.** A rotated token replayed within 30 s (two tabs, or a reload
  that aborted the response carrying the new cookie) now gets a fresh token instead of signing the
  user out. Later reuse still revokes the whole family. [ADR 0007](docs/adr/0007-auth-sessions.md)
  is updated.
- **The sitemap is rendered per request.** A build-time render inside Docker cached an empty
  sitemap for an hour.
- Category reorder now rejects partial lists.

### Sprint 4 acceptance criteria

| Criterion                                                                    | Status                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Filtering "Sofas, width 180–220 cm, under AED 3,000" returns correct results | ✅ API integration test against real Meilisearch: exactly the 3 matching sofas, excluding the over-wide, over-priced, mixed-variant, other-category and draft products. Full-stack e2e drives the same filter **through the filter UI** and checks the cards and the price-sorted order. |
| Product pages are server-rendered and indexable                              | ✅ e2e fetches the raw HTML: title, canonical, hreflang, Product JSON-LD and content are present before any JavaScript runs; not `noindex`. The sitemap lists the pages.                                                                                                                 |
| Both languages pass visual review                                            | ✅ Automated: Arabic listing renders RTL with Arabic names and plural forms. ⏳ A human visual review of the Arabic copy is still open (Q7).                                                                                                                                             |
| Lighthouse budget: LCP < 2.5 s on product pages                              | ✅ Measured in e2e with a `PerformanceObserver`, locally against the production build. A full Lighthouse CI run is deferred with deployment.                                                                                                                                             |

### Verification (2026-12-08)

| Check                                                                | Result         |
| -------------------------------------------------------------------- | -------------- |
| `pnpm turbo run lint typecheck test build`                           | ✅ 29/29 tasks |
| `apps/api` (unit + integration on real Postgres **and Meilisearch**) | ✅ 70 passed   |
| `apps/web` unit                                                      | ✅ 13 passed   |
| Web shell Playwright (no API, desktop + mobile)                      | ✅ 20 passed   |
| Full-stack Playwright (Sprints 1, 2 and 4), **repeated 6×**          | ✅ 84/84       |
| OpenAPI client regenerates without drift                             | ✅             |

---

## Sprint 2 — what was built

### BE (`apps/api`)

- **Migration `0003_catalog`:**
  - `categories`, `products`, `product_variants`, `product_media`, `assets_3d`
  - database CHECK constraints: W/D/H > 0, seat height ≤ height, price ≥ 0, stock ≥ 0,
    ISO-4217 currency code
  - **seeds the 21 launch categories** (en/ar names, placement rules) and the **house vendor**
- **Public:**
  - `GET /v1/categories` (data, not code)
  - `GET /v1/assets/{id}/lod/{0|1|2}.glb` and `GET /v1/media/{id}` (immutable, cacheable)
- **Admin** (`@Roles("admin")`):
  - products: list with search and status filter, create, get, update, publish (needs at least
    one variant)
  - variants: create, update, delete. **W × D × H are mandatory integer mm**, and SKUs are unique
    (409 on clash).
  - model upload (`.glb`, ≤ 100 MB) → 202 with asset status; asset status lookup
  - product images (PNG/JPEG/WebP)
- **Queue:** BullMQ `asset-processing`, with `jobId = assetId`, 3 attempts with backoff, and a
  `QueueEvents` listener that records results. Results for jobs that finished while the API was
  down are reconciled at startup.
- **Model activation rules:**
  - Only a `ready` result whose declared size still equals the variant's size becomes the active
    model.
  - A rejected upload keeps the previous model active.
  - Changing W/D/H deactivates the model and **automatically re-checks the latest source** against
    the new size.
- Database unique-constraint errors map to 409 in the global error filter.

### Asset worker (`apps/asset-worker`, new)

- The pipeline:
  - glTF validator
  - world-space bounding box
  - **±2% scale check** with hints: unit mistakes (mm / cm / inch / feet), 90° rotation, Z-up,
    uniform mis-scaling
  - **normalisation** to the exact declared size, origin at the bottom centre
  - dedup / prune / weld
  - **LOD0 / LOD1 (50%) / LOD2 (15%)** with WebP textures, quantisation and
    **EXT_meshopt_compression**
  - a **5 MB** budget on LOD0
- Stateless: reads and writes S3 and returns a validated result (`packages/jobs`, new). Model
  problems become a `rejected` result without retry; infrastructure errors are retried.
- Accepts Draco-compressed input.
- Dockerised, and part of `docker compose up`.

### FE (`apps/web`)

- **`<ProductViewer3D>`** (React Three Fiber + drei):
  - orbit and zoom, lights, contact shadow
  - **W × D × H overlay** (dimension lines and labels) at true scale, with units through
    `@homecraft/geometry`
  - a dimension-accurate placeholder box when there is no model yet
  - an error boundary
- **Admin catalog** (`/admin/products`, now the admin home):
  - list with search and status tabs
  - create product
  - editor: details, status, variants (mm inputs, AED price input → fils, weight in kg)
  - per-variant 3D preview, model upload with live processing status, the pipeline report and
    rejection hints
  - images
- English and Arabic strings for everything. Money helpers (`parseMajorToMinor`, `formatPrice`)
  are unit-tested.

### Fixes along the way

- **Refresh-token race:** a losing concurrent refresh no longer clears the browser cookie, and a
  stale refresh failure can no longer sign out a newer session (found by repeating the e2e suite).
- Local and CI `AUTH_RATE_LIMIT_PER_MINUTE` set to 120; production keeps the default of 20.
- `MAIL_FROM` is quoted in `.env` files so they can be sourced by a shell.

### Sprint 2 acceptance criteria

| Criterion                                                                             | Status                                                                                                                                              |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Uploading a correct GLB yields an optimised model under 5 MB with matching dimensions | ✅ Worker tests: output measures exactly 2000 × 900 × 850 mm, origin at the bottom centre, meshopt. Full-stack e2e: "Approved", served LOD0 < 5 MB. |
| A model scaled wrong by 10% is rejected with a clear message                          | ✅ "width is 2200 mm, declared 2000 mm (+10.0%)" plus the hint "uniformly larger … by 10.0%". The previous model stays active.                      |
| Viewer shows the dimension overlay                                                    | ✅ Labels "W 200 cm / D 90 cm / H 85 cm", asserted in e2e                                                                                           |

### Verification (2026-12-08)

| Check                                                       | Result                              |
| ----------------------------------------------------------- | ----------------------------------- |
| `pnpm turbo run lint typecheck test build`                  | ✅ 29/29 tasks                      |
| `apps/api` (unit + integration on real Postgres)            | ✅ 59 passed (13 new catalog tests) |
| `apps/asset-worker`                                         | ✅ 12 passed                        |
| `apps/web` unit                                             | ✅ 8 passed                         |
| Full-stack Playwright (accounts + catalog), **repeated 3×** | ✅ 21/21                            |
| OpenAPI client regenerates without drift                    | ✅                                  |

### Deferred (ADR 0008)

- KTX2 textures (needs `toktx` in the worker image); WebP is used now.
- Automatic thumbnails (needs headless WebGL).
- Presigned S3 uploads (with the CDN).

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

## Next: Sprint 14 — Hardening and launch

- Load test (1,000 shoppers, 50 concurrent AI jobs), rate limiting, dependency and container
  scanning; backups with a restore drill.
- Data protection: data export and deletion, cookie consent, user-controlled deletion of uploaded
  photos and plans.
- Accessibility pass (WCAG 2.2 AA for the store and checkout, keyboard alternatives in the 2D
  editor), final Arabic copy review, empty and error states.
- Analytics events (design started, AI design accepted, design → cart), admin dashboards,
  runbooks; vendor and 3D model guides.
- Production deployment, autoscaling and the WAF stay deferred under the local-only scope.
