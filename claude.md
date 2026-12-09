HomeCraft Marketplace — Implementation Plan & Sprints
Dec 6, 2026 · @SomarianA
1. Product overview
HomeCraft is a multi-vendor marketplace for furniture and home products where shoppers design their home in true-to-scale 2D and 3D, get AI-generated room designs within their budget, walk through the result, and buy every item from one cart. The plan below runs as 15 two-week sprints (Sprint 0 to Sprint 14), about 30 weeks, and is written to be handed directly to implementing agents.
Who uses it
Role	What they do
Shopper	Browses, designs rooms, uses the AI designer, takes the virtual tour, buys
Vendor (company)	Lists products with exact dimensions and 3D models, manages stock, prices and orders
Platform admin	Approves vendors and products, manages categories, sample plans, payouts, disputes
Core capabilities
1.	Multi-vendor catalog covering the 21 launch categories: Beds & mattresses, Tables & chairs, Sofas & armchairs, Desks & desk chairs, Outdoor, Textiles & rugs, Storage & organisation, Baby & children, Decoration, Lighting, Cookware & tableware, Bathroom, Laundry & cleaning, Plants & pots, Kitchen & appliances, Home improvement, Smart home, Home electronics, Pet products, Small storage & organisers, Window treatments. Categories are data, not code, so admins can add more.
2.	Home planner with three ways to start: upload a floor plan (image or PDF), upload photos of rooms, or pick a sample home plan from a library.
3.	Manual design: drag and drop products into the plan in 2D (top view) and 3D, with snapping, rotation, collision and clearance checks.
4a.	Shoppers' own items (added 2026-12-09): besides the admin-managed catalog, a shopper can add furniture they already own (name, W × D × H mm, placement, colour, optional photo) to a private "My items" library and place it in any design. Own items are true-scale placeholder blocks: they count in fit checks and the AI designer must work around them, but they are never sold, priced or added to the cart, and other shoppers never see them.
4.	AI designer: the shopper states style, room use, must-haves and a price range; agents produce several furnished layouts using only real, in-stock catalog items that physically fit, and explain each choice.
5.	True scale everywhere: every wall, door, window and product is stored in millimetres and rendered 1:1, so what fits on screen fits in the home.
6.	Virtual tour: a first-person or third-person avatar walks through the designed home with collision, realistic lighting and mobile touch controls.
7.	Design to cart: one click turns a design into a bill of materials and a multi-vendor cart, split into per-vendor orders at checkout.
Assumptions to confirm
•	Launch market is the UAE (the reference links are IKEA UAE), so English and Arabic (RTL) and AED pricing are in scope; change in Sprint 0 if not.
•	Vendors supply 3D models (GLB/glTF) for planner-enabled products; products without a model use a dimension-accurate placeholder box until one is added.
•	Payments use a marketplace payment provider with split payouts (Stripe Connect is assumed); confirm availability for the vendors' countries.
2. Recommended tech stack
Use TypeScript end to end for the web app and NestJS API, and Python only where the AI and computer-vision ecosystem lives (floor plan recognition, room reconstruction, agents). Pin the latest stable or LTS version of each tool at Sprint 0 and record it in the repo.
Frontend
Concern	Choice	Why
Framework	Next.js (App Router) + React + TypeScript	SEO for the catalog (server rendering), fast product pages, one codebase for storefront, planner, vendor portal and admin
3D engine	Three.js via React Three Fiber + drei	Most mature web 3D stack; declarative scene in React; large ecosystem of helpers
Physics / collision	Rapier (via @react-three/rapier)	Walking avatar, wall and furniture collision in the virtual tour
2D plan editor	Konva.js (react-konva)	Fast canvas editing of walls, rooms, doors and furniture footprints in top view
State	Zustand (planner scene) + TanStack Query (server data)	Scene state outside React re-renders; cached API calls
Undo/redo	Command pattern over the scene store (or Immer patches)	Every planner action reversible
UI	Tailwind CSS + shadcn/ui (Radix)	Accessible components, easy RTL support
i18n	next-intl	English + Arabic with RTL
3D asset tooling	glTF-Transform, Draco / Meshopt compression, KTX2 textures	Small, fast-loading models
AR (optional, late)	WebXR / model-viewer	View one product in your real room on a phone
Backend (NestJS)
Concern	Choice
API	NestJS modular monolith, REST (OpenAPI generated) + WebSocket gateway for AI job progress and chat streaming
Database	PostgreSQL with Prisma ORM; pgvector extension for product embeddings
Cache / queues	Redis + BullMQ (3D asset processing, AI job dispatch, emails, search indexing)
Search	Meilisearch (simple to run, typo tolerant, facets); OpenSearch if scale demands later
Files	S3-compatible object storage (MinIO locally) + CDN; signed upload URLs
Auth	JWT access + refresh tokens, OAuth (Google, Apple), RBAC with roles shopper / vendor_staff / vendor_admin / admin
Payments	Stripe Connect (marketplace split payouts), webhooks handled idempotently
Email / notifications	Transactional email provider via a NestJS notification module
Validation	class-validator DTOs + shared Zod schemas for scene JSON
AI and Python services
Concern	Choice
Service framework	Python FastAPI, called by NestJS over internal HTTP and via Redis/BullMQ-compatible job queue (or Celery) for long jobs
Agent orchestration	LangGraph (stateful, multi-step agents with tool calls, retries and human-in-the-loop)
LLM	Claude via the Anthropic API: a larger model (Claude Opus or Sonnet) for the design planner agent, a fast model (Claude Haiku) for chat, tagging and classification; vision input for photos and floor plans
Floor plan recognition	Vision LLM for room labels and dimension text + a segmentation model for walls, doors and windows (train or fine-tune on public floor plan datasets such as CubiCasa5k), OpenCV for vectorising
Room photo understanding	Monocular depth estimation + room layout estimation + segmentation (e.g. SAM-family models) to find walls, floor, windows and existing furniture; user-confirmed dimensions fix the scale
Layout solver	Python constraint solver (OR-Tools CP-SAT or a custom search) that places items so they fit, keep walkways clear and respect door swings; the LLM proposes, the solver verifies
Embeddings	Text + image embeddings of products stored in pgvector for style matching and "similar items"
Optional	Server-side photoreal renders with Blender (headless) for "HD snapshot" of a design
Infrastructure
•	Monorepo: pnpm + Turborepo for TypeScript apps and packages; Python services in the same repo with uv / Poetry.
•	Containers: Docker Compose for local; Kubernetes (or a managed container platform) in production; GPU node pool only for vision models.
•	CI/CD: GitHub Actions — lint, type-check, unit tests, e2e (Playwright), image build, deploy to staging on merge to main.
•	Observability: OpenTelemetry traces across NestJS and Python, Sentry for errors, Prometheus + Grafana for metrics, LLM call logging with cost per request.
3. System architecture
One Next.js web app talks only to the NestJS API; NestJS owns all business data and delegates heavy AI and vision work to Python services through a job queue, so the browser never calls Python or the LLM directly.
 
system architecture · web, API, data, workers
The browser reaches only the API (and the CDN for 3D models); long-running work goes through Redis queues to the workers, which write results back to PostgreSQL and S3.
Responsibilities
•	Next.js web app: storefront, planner (2D + 3D), virtual tour, vendor portal, admin console. All 3D rendering runs in the browser.
•	NestJS API: auth, catalog, vendors, search indexing, projects and designs, cart, orders, payments, AI job orchestration, WebSocket progress events.
•	Python AI service (FastAPI): floor plan recognition, room photo reconstruction, layout solver, agent graphs (LangGraph), embeddings.
•	Asset worker (Node): validates and optimises vendor 3D models, generates thumbnails and checks model size against declared product dimensions.
•	Data: PostgreSQL (+ pgvector), Redis, Meilisearch, S3 storage + CDN.
Monorepo layout
homecraft/
  apps/
    web/                 # Next.js: storefront, planner, tour, vendor portal, admin
    api/                 # NestJS modular monolith
    asset-worker/        # Node worker: GLB validation, compression, thumbnails
  services/
    ai/                  # Python FastAPI: agents, solver, embeddings
    vision/              # Python: floor plan + room photo models (GPU)
  packages/
    scene-schema/        # Shared Zod schema + TS types for Plan/Design JSON (units: mm)
    geometry/            # Shared TS geometry: polygons, snapping, collision, clearance
    ui/                  # Shared React components (shadcn based)
    api-client/          # Generated OpenAPI client
    config/              # eslint, tsconfig, tailwind presets
  infra/                 # docker-compose, k8s manifests, terraform
  docs/                  # ADRs, this plan, API contracts
NestJS modules
auth, users, vendors, catalog (categories, products, variants, dimensions), assets (3D + media), inventory, pricing, search, projects (homes, floors, rooms), designs (scene versions), samples (sample home plans), ai-jobs, cart, orders, payments, payouts, reviews, notifications, admin, analytics.
Contracts between services
•	The scene JSON in packages/scene-schema is the single contract shared by the 2D editor, 3D viewer, NestJS and Python. Python mirrors it with Pydantic models generated from the JSON Schema export.
•	AI requests are jobs: POST /ai-jobs returns a job id; progress and results arrive over WebSocket and are stored on the job record.
•	Every AI result is a proposed scene diff that the user accepts, edits or rejects — never a silent overwrite.
4. Domain model and scale rules
All lengths are stored as integer millimetres and the 3D scene uses 1 unit = 1 metre; any code that mixes units fails review.
Core entities
Entity	Key fields
Vendor	legal name, country, status (pending / approved / suspended), payout account, staff users
Category	slug, name (en/ar), parent, sort order, placement rules (floor / wall / ceiling / on-surface / outdoor)
Product	vendor, category, title, description, brand, style tags, colours, materials, status
ProductVariant	SKU, price (minor units + currency), stock, width / depth / height mm, seat height, weight, colour/material, 3D asset id
Asset3D	GLB url, optimised url, LOD urls, measured bounding box mm, scale check result, thumbnail
Home (project)	owner, name, source (upload / photos / sample / blank), floors
Floor plan	walls, openings (doors, windows), rooms (polygons + type), ceiling height, calibration
Design	home, version, scene JSON, budget, style, status (draft / AI proposal / final), total price
PlacedItem (inside scene)	variant id, position x/y/z mm, rotation deg, wall id (if wall-mounted), locked flag
SampleHomePlan	name, type (studio, 1BR, 2BR, villa…), area m², floor plan, thumbnail
AIJob	type (plan-recognition, room-reconstruction, design, chat), input refs, status, progress, result, cost
Cart / Order / VendorOrder	cart items from catalog or from a design; order split into one VendorOrder per vendor
Scene JSON (shared contract, simplified)
{
  "schemaVersion": 1,
  "units": "mm",
  "floors": [{
    "id": "f1", "ceilingHeight": 2700,
    "walls": [{ "id": "w1", "a": [0, 0], "b": [4200, 0], "thickness": 150 }],
    "openings": [{ "id": "d1", "wallId": "w1", "type": "door", "offset": 600, "width": 900, "height": 2100, "swing": "in-left" }],
    "rooms": [{ "id": "r1", "type": "living", "polygon": [[0,0],[4200,0],[4200,3600],[0,3600]], "floorMaterial": "oak" }],
    "items": [{ "id": "i1", "variantId": "var_123", "pos": [1200, 0, 1800], "rotY": 90, "wallId": null }]
  }]
}
Scale and realism rules (non-negotiable)
1.	Product dimensions are mandatory (W × D × H mm) before a variant can be placed in the planner.
2.	3D model check: the asset worker measures each GLB's bounding box and compares it to the declared dimensions. Within ±2% is accepted; outside that, the model is rejected with a report. The model is then normalised so its bounding box exactly equals the declared size, origin at bottom-centre, facing +Z.
3.	Floor plan calibration: an uploaded plan is unusable until it has a scale — read from dimension text by AI, or set by the user drawing a line over a known length (e.g. a 900 mm door). The UI shows the computed room areas so the user can sanity-check.
4.	Room photo scale: photos alone cannot give reliable absolute size; the user must confirm at least one real measurement (wall length or ceiling height) before the room is used for fitting.
5.	Fit checks run in shared packages/geometry code (same results in browser and server): item-to-wall and item-to-item collision on footprint polygons, ceiling height, door swing arcs, window sill heights for wall items, minimum walkway clearance (default 800 mm, configurable).
6.	Placement rules by category: floor items rest on the floor, wall items snap to walls at a set height, ceiling lights hang from the ceiling, rugs sit under furniture, decor sits on surfaces.
7.	Measurements on screen: dimension lines and distances to walls are shown live while dragging, in cm or inches by user preference (storage stays mm).
5. Sprint plan
15 two-week sprints take the product from an empty repo to launch: the marketplace can sell by Sprint 5, manual true-scale design works by Sprint 7, AI design by Sprint 11, and the virtual tour by Sprint 12.
 
roadmap · 7 phases over 15 sprints
Phases run in sequence; the AI phases build on the true-scale planner, so the planner must pass its acceptance criteria before Sprint 8 starts.
Each sprint lists its goal, work per agent track and acceptance criteria. Agent tracks: FE (Next.js / UI), 3D (Three.js / R3F / geometry), BE (NestJS), AI (Python agents, vision, solver), QA/DevOps. A sprint is done only when every acceptance criterion passes in staging.
Sprint 0 — Foundations (weeks 1–2)
Goal: a running skeleton every agent can build on.
•	QA/DevOps: pnpm + Turborepo monorepo with the layout in section 3; Docker Compose with Postgres (+ pgvector), Redis, Meilisearch, MinIO; GitHub Actions for lint, type-check, test, build; staging environment; Sentry and OpenTelemetry wired.
•	BE: NestJS app with config module, Prisma, health check, global validation pipe, error format, OpenAPI generation into packages/api-client; Python FastAPI skeleton in services/ai with health check and shared auth (service token).
•	FE: Next.js app with Tailwind, shadcn/ui, next-intl (en + ar, RTL switch), layout shell (header, category mega-menu placeholder, footer), route groups for (store), (planner), (vendor), (admin).
•	3D: packages/scene-schema v1 (Zod + JSON Schema export) and packages/geometry with unit helpers (mm ↔ m) and tests.
•	All: ADRs for stack choices; pinned versions; contribution rules (section 6).
Acceptance: docker compose up starts everything; CI green on an empty PR; web, API and AI health endpoints reachable on staging; scene schema validates the example in section 4.
Sprint 1 — Accounts, roles and vendor onboarding (weeks 3–4)
Goal: shoppers, vendors and admins can sign in with the right permissions.
•	BE: users, auth (email + password, Google, Apple), JWT access/refresh with rotation, RBAC guards; vendor application flow (company details, trade licence upload, payout country), admin approve/reject; audit log table.
•	FE: sign up / sign in / reset password; account page; vendor application wizard; admin vendor review queue.
•	QA: e2e tests for each role's sign-in and forbidden routes.
Acceptance: a vendor applies, an admin approves, the vendor's staff can sign in to the vendor portal; a shopper cannot reach vendor or admin routes (API returns 403).
Sprint 2 — Catalog model and 3D asset pipeline (weeks 5–6)
Goal: products with exact dimensions and validated 3D models exist in the database.
•	BE: categories (seed the 21 launch categories with en/ar names and placement rules), products, variants with mandatory W/D/H mm, media, style tags; signed upload URLs to S3.
•	3D / asset worker: BullMQ job that takes an uploaded GLB/glTF, validates it (glTF validator), measures bounding box, compares to declared dimensions (±2%), normalises origin and orientation, compresses (Draco/Meshopt, KTX2 textures), generates 2 LODs and a thumbnail; writes a report to Asset3D.
•	FE: reusable <ProductViewer3D> component (orbit, zoom, dimension overlay showing W × D × H).
Acceptance: uploading a correct GLB yields an optimised model under 5 MB with matching dimensions; a model scaled wrong by 10% is rejected with a clear message; viewer shows the dimension overlay.
Sprint 3 — Vendor portal (weeks 7–8)
Goal: vendors manage their own catalog, stock and prices.
•	FE: vendor dashboard; product create/edit form (dimensions, variants, media, 3D upload with live validation report); product list with filters; bulk CSV/XLSX import with a downloadable template and row-level error report; stock and price editing.
•	BE: vendor-scoped product CRUD; bulk import job; product status workflow (draft → in review → published); admin moderation endpoints; inventory and price history.
•	FE (admin): product moderation queue, category management (add/rename/reorder categories, placement rules).
Acceptance: a vendor imports 500 products from CSV with errors reported per row; an admin publishes them; a vendor can never see or edit another vendor's products (tested).
Sprint 4 — Storefront and search (weeks 9–10)
Goal: shoppers find and inspect products across all vendors.
•	BE: Meilisearch indexing on publish/update; facets for category, vendor, price, colour, material, style and dimension ranges (e.g. sofas under 220 cm wide); product and category read APIs with caching.
•	FE: home page, category mega-menu with the 21 categories, category listing with filters and sort, search with typo tolerance and suggestions, product page (gallery, variants, price, stock, vendor, dimensions table, 3D viewer, "Add to my design" placeholder), vendor storefront page; full Arabic RTL check.
•	QA: Lighthouse budget (LCP < 2.5 s on product pages), SEO metadata, sitemap.
Acceptance: filtering "Sofas, width 180–220 cm, under AED 3,000" returns correct results; product pages are server-rendered and indexable; both languages pass visual review.
Sprint 5 — Cart, checkout and multi-vendor orders (weeks 11–12)
Goal: the marketplace can take real orders and pay vendors.
•	BE: cart (guest + signed in, merge on login), stock reservation, delivery address and per-vendor delivery fee rules, checkout with Stripe Connect (payment intent, application fee for the platform), webhooks (idempotent), order split into VendorOrders, order status workflow, refunds, payout reports, email notifications.
•	FE: cart grouped by vendor, checkout, order confirmation, order history; vendor order management (accept, ship with tracking, cancel); admin orders and disputes view.
•	QA: payment test-mode e2e, webhook replay tests, stock race-condition tests.
Acceptance: one checkout with items from 3 vendors creates 1 payment and 3 vendor orders; each vendor sees only its order; platform fee and vendor payouts reconcile to the cent.
Sprint 6 — Home planner: 2D floor plan editor and sample plans (weeks 13–14)
Goal: a shopper can create an accurate floor plan by hand or start from a sample.
•	FE / 3D: planner route with Konva 2D editor: draw walls (snap to 0/45/90°, snap to endpoints), set wall length by typing, wall thickness, auto-detect rooms from closed walls, room type and name, add doors (with swing) and windows, ceiling height per floor, live dimension lines and room areas, grid in cm/inch, pan/zoom, undo/redo, autosave.
•	BE: homes, floors, designs with versioned scene JSON (validated by scene-schema), autosave endpoint, design list; sample home plans module + admin editor; seed 15+ sample plans (studio, 1BR, 2BR, 3BR, villa, office).
•	3D: packages/geometry: polygon area, room detection from wall graph, opening placement on walls, unit-tested.
Acceptance: drawing a 4.20 × 3.60 m room shows 15.12 m²; a sample plan can be copied into "My homes" and edited; reload restores the exact plan; undo/redo works for every action.
Sprint 7 — 3D view and drag-and-drop furnishing (weeks 15–16)
Goal: shoppers furnish rooms with real products at true scale in 2D and 3D.
•	3D: generate 3D from the plan (extruded walls with door/window cut-outs, floors, ceilings, materials); synced 2D/3D split view; product panel to drag items into the scene; placement rules by category (floor, wall, ceiling, on-surface); snapping to walls and other items; rotate (15° steps + free); collision and clearance warnings using packages/geometry; distance-to-wall labels while dragging; swap variant/colour in place; lock items; wall/floor material picker; lazy-load and LOD for models.
•	FE: product browser inside the planner with filters and "fits in this spot" filter; design summary panel with total price, per-vendor breakdown and stock status; "Add whole design to cart".
•	BE: design bill-of-materials endpoint (prices and stock re-checked live); share design link (read-only).
Acceptance: a 200 cm sofa measures exactly 200 cm with the measuring tool in both views; an item overlapping a wall or blocking a door swing shows a warning; a design with 12 items goes to the cart in one click with correct totals; 60 fps on a mid-range laptop with 50 items.
Sprint 8 — Floor plan upload and recognition (weeks 17–18)
Goal: an uploaded floor plan image or PDF becomes an editable, correctly scaled plan.
•	AI / vision: POST /recognize-plan job: PDF → image, deskew and clean (OpenCV); segmentation model for walls, doors, windows; vectorise walls into line segments and merge; room polygons; vision LLM (Claude) reads room labels and dimension text (e.g. "4.20 m", "12'6"") and proposes scale; output = scene JSON + confidence per element.
•	Data: evaluation set of 100+ labelled plans (public datasets + hand-labelled local plans); metric = wall IoU and room count accuracy; target ≥ 85% walls correct before release.
•	BE: ai-jobs module (create, status, result, cost), file upload, WebSocket progress events, job retries and timeouts.
•	FE: upload flow with progress; overlay of detected plan on the original image; low-confidence elements highlighted; calibration tool (draw over a known length); "accept and edit" into the 2D editor.
Acceptance: for the evaluation set, at least 85% of walls are detected; every recognised plan must be calibrated before furnishing; the user can fix any wrong wall in the editor.
Sprint 9 — Room photos to 3D room (weeks 19–20)
Goal: photos of a real room become a true-scale 3D room the shopper can furnish.
•	AI / vision: pipeline: per-photo depth estimation + room layout estimation (wall/floor/ceiling planes) + segmentation of windows, doors and existing furniture; vision LLM describes style, colours, materials and existing items; combine 1–6 photos of one room into a room box/polygon; scale from the user-confirmed measurement.
•	FE: guided capture tips (corners visible, one photo per wall); upload; ask for one known measurement; show the reconstructed room next to the photos for confirmation; let the user mark items to keep (e.g. existing bed) as placeholder blocks with entered dimensions.
•	AI: style profile extraction (e.g. "Scandinavian, light oak, white walls") stored on the room for later recommendations.
•	FE / BE (added 2026-12-09): "My items" library (create, edit, delete, optional photo) available from the planner's product panel; items to keep from photos are saved there too.
Acceptance: a rectangular room photographed from 4 corners reconstructs within ±5% of real dimensions after calibration; the detected style profile is shown and editable; result opens in the planner. Own items can be added to any design, render at their exact size in 2D and 3D, take part in fit warnings, and are excluded from prices, the bill of materials and the cart.
Sprint 10 — AI design agent (weeks 21–22)
Goal: the AI furnishes a room with real, in-stock products that fit and stay within budget.
•	AI: LangGraph "Designer" graph: (1) Brief agent turns the user's answers (room use, style, colours, must-haves, items to keep, budget min/max, preferred vendors) into a structured brief; (2) Planner agent decides zones and item list per room (e.g. sofa + coffee table + rug + floor lamp); (3) Catalog agent retrieves candidates via tools search_products, similar_by_style (pgvector), check_stock; (4) Layout solver (OR-Tools) places items with collision, clearances, door swings and wall rules; (5) Budget optimiser swaps items to hit the budget; (6) Critic agent checks the result against the brief and rules and loops back if needed. Output: 3 alternative designs (e.g. budget / balanced / premium) each with a short rationale per item.
•	BE: design-brief endpoints; AI job type design; results stored as Design versions with status "AI proposal"; LLM cost tracking per job and per user rate limits.
•	FE: preference wizard (style picker with images, budget slider, must-haves); progress view; compare 3 proposals side by side in 3D; accept one, then edit by hand; "why this item" tooltips.
Acceptance: for 20 test rooms, 100% of AI designs have no collisions or blocked doors, every item is in stock, and total price is within the stated budget; median job time under 60 s.
Sprint 11 — AI assistant and recommendations (weeks 23–24)
Goal: shoppers can talk to the planner and get smart suggestions while designing by hand.
•	AI: chat agent in the planner with tools that act on the scene: "replace the sofa with a cheaper grey one", "add a desk by the window", "make it more minimal", "what fits in this corner?"; every change returned as a scene diff the user previews and accepts; streaming responses.
•	AI / BE: recommendation service: complete-the-look (items that go with what is placed), similar items, "fits here" suggestions for a selected empty area, cheaper alternatives; product embeddings refreshed on catalog change.
•	FE: chat side panel with diff preview (ghosted items in 3D), suggestion chips on selected items, budget meter that updates live.
•	QA: prompt-injection tests (product descriptions are untrusted text), red-team cases, evaluation suite for assistant actions.
Acceptance: 90% of a 50-command evaluation set produces the intended scene change; no scene change is applied without user confirmation; suggestions always respect the room's free space.
Sprint 12 — Virtual tour with a walking person (weeks 25–26)
Goal: the shopper walks through the designed home as a person at real eye height.
•	3D: tour mode with first-person camera (eye height 1.60 m, adjustable) and optional third-person avatar (rigged human model with idle/walk animations, 1.75 m tall for scale); Rapier character controller with collision against walls and furniture; doors open on approach; stairs/levels if multi-floor; WASD + mouse on desktop, virtual joystick + look on mobile; teleport points per room; minimap from the 2D plan; click an item to see its product card and add to cart.
•	3D: day/night lighting presets, light fixtures from the catalog actually emit light, environment map per window direction.
•	FE: "Start tour" from planner and from shared links; screenshot capture.
Acceptance: the avatar cannot pass through walls or furniture; the avatar passes a 70 cm gap between furniture but is blocked by a 40 cm gap; 30+ fps on a recent mid-range phone for a 3-room apartment.
Sprint 13 — Realism, performance and sharing (weeks 27–28)
Goal: designs look photographic enough to trust and load fast.
•	3D: PBR material standards for vendors (documented), soft shadows, ambient occlusion, tone mapping, optional baked lighting for static walls; instancing for repeated items; texture streaming; quality presets (low / medium / high) chosen by device.
•	AI (optional): server-side HD render of a design view with headless Blender, delivered by email/link.
•	FE / BE: public share pages for designs and tours (with Open Graph images), "duplicate this design", saved favourites, design history and restore.
•	3D: AR quick look/WebXR for a single product on mobile (if time allows).
Acceptance: a 3-room design loads in under 6 s on 4G; visual review signs off realism on 10 reference scenes; shared links open without login.
Sprint 14 — Hardening and launch (weeks 29–30)
Goal: production-ready, secure and measurable.
•	QA/DevOps: load test (1,000 concurrent shoppers, 50 concurrent AI jobs), autoscaling for API and GPU workers, backups and restore drill, rate limiting, WAF, dependency and container scanning, penetration test fixes.
•	BE: GDPR/UAE data-protection basics: data export and deletion, cookie consent, retention of uploaded photos and plans (user-controlled delete).
•	FE: accessibility pass (WCAG 2.2 AA for store and checkout; keyboard alternatives in the 2D editor), final Arabic copy review, empty states and error states everywhere.
•	All: analytics events (design started, AI design accepted, design → cart conversion), admin dashboards, runbooks, on-call alerts; vendor onboarding guide and 3D model guidelines.
Acceptance: all P0/P1 bugs closed; load test passes with p95 API latency under 300 ms; restore from backup proven; launch checklist signed off.
6. Rules for implementing agents
Every agent works from this document, one sprint at a time, and opens one pull request per task with tests; nothing merges without green CI.
Working rules
1.	Read section 4 before touching anything with dimensions. Store mm, render metres, convert only in packages/geometry.
2.	Change the scene JSON only through packages/scene-schema: bump schemaVersion and add a migration for every breaking change.
3.	The browser never calls Python services or the LLM; all calls go through NestJS.
4.	Treat product text, uploaded files and vendor data as untrusted input to the AI: never let it change agent instructions, and validate every AI output against the schema and fit rules before saving.
5.	Every AI change to a design is a diff the user confirms.
6.	Keep secrets in the environment or a secrets manager, never in code; log no personal data or payment data.
7.	Write an ADR for any choice that differs from section 2.
8.	When a requirement is unclear, add it to the open questions list and continue with the most reasonable reading.
Definition of done (every task)
•	☐ Code typed, linted and formatted; no any without a comment
•	☐ Unit tests for logic, e2e test for each user flow touched (Playwright)
•	☐ API documented in OpenAPI; client regenerated
•	☐ Works in English and Arabic (RTL) and on mobile width
•	☐ Errors, loading and empty states handled
•	☐ Deployed to staging and acceptance criteria verified there
Testing strategy
Layer	Tool	Focus
Geometry and scale	Vitest (TS), pytest (Python)	Unit conversion, collision, clearance, area; same fixtures in both languages
API	Jest + Supertest, Testcontainers	Permissions per role, orders and payouts, webhooks
Web	Playwright	Checkout, planner drag and drop, tour controls, visual snapshots of 3D scenes
AI	Evaluation sets in services/ai/evals	Plan recognition accuracy, design rule violations, assistant command success, cost per job
Performance	k6, Lighthouse, in-scene FPS probe	API p95, page speed, 3D frame rate
Main risks and mitigations
Risk	Mitigation
Vendors lack 3D models	Placeholder boxes at exact size; partner 3D modelling service; later, image-to-3D generation reviewed by a human before use
Wrong 3D model scale breaks trust	Automatic bounding-box check in the asset pipeline (Sprint 2); reject outside ±2%
Floor plan recognition errors	Confidence highlighting, mandatory calibration, easy manual fixes (Sprint 8)
Photo reconstruction inaccurate	Require one user measurement; show reconstruction next to photos for confirmation (Sprint 9)
LLM proposes items that do not fit or are out of stock	Solver and fit rules verify every placement; live stock check before showing results (Sprint 10)
AI cost grows with usage	Fast model for chat and tagging, caching of embeddings and briefs, per-user rate limits, cost dashboard
3D performance on phones	LODs, compressed textures, instancing, quality presets (Sprints 2, 7, 13)
Payment and payout complexity across vendors	Stripe Connect from Sprint 5, reconciliation tests, admin dispute tools

