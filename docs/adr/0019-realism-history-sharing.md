# ADR 0019: Realism presets, design history and sharing

- Status: accepted
- Date: 2026-12-10
- Sprint: 13

## Context

Sprint 13: "designs look photographic enough to trust and load fast". The acceptance:

- a 3-room design loads in under 6 s on 4G
- a visual review signs off realism on 10 reference scenes
- shared links open without logging in

The sprint also asks for:

- PBR standards for vendor models
- soft shadows, ambient occlusion and tone mapping
- instancing and texture streaming
- quality presets by device
- public share pages with Open Graph images
- duplicate, favourites, and design history with restore
- optional server-side HD renders and AR

## Decisions

### Realism and quality presets

- **One realism module** (`components/three/realism.tsx`), used by the planner's 3D view and the
  tour:
  - an **image-based studio environment** built in the browser (three.js `RoomEnvironment`
    prefiltered with PMREM), so PBR materials reflect believably without downloading HDR files
  - **soft PCF shadows**
  - on the high preset, **N8AO ambient occlusion** and ACES filmic tone mapping as a post-process
    (`@react-three/postprocessing`)
- **Presets**:

  | Preset | Pixel ratio | Shadows   | Antialiasing | Ambient occlusion |
  | ------ | ----------- | --------- | ------------ | ----------------- |
  | low    | 1           | none      | no           | no                |
  | medium | up to 1.5   | 1024 soft | yes          | no                |
  | high   | up to 2     | 2048 soft | yes          | yes               |
  - Chosen by device: a touch device with 4 cores or 4 GB or less gets low, other touch devices
    medium; a desktop with 8+ cores and 8 GB gets high, others medium.
  - When chosen automatically and WebGL turns out to run in software (SwiftShader, llvmpipe),
    the preset drops to low.
  - Shoppers can pick a preset (remembered in the browser); `?quality=` overrides it for testing.

- **Instancing**: in the tour, products drawn as boxes of the same size and colour share one
  instanced mesh, and a click still opens the right product card. The editor keeps one mesh per
  item, because items there are dragged and selected individually.
- **Texture streaming**: product models already come as three levels of detail with capped
  texture sizes (2048 / 1024 / 512), drawn by distance.
  - Today every level of a product downloads when it first appears. Loading the smallest level
    first and the detailed one on demand is a follow-up (Q24); the demo catalog has no models
    yet, so it does not affect the measured load time.
- **PBR standard** for product models: [docs/3d-model-guidelines.md](../3d-model-guidelines.md),
  covering metallic-roughness only, colour spaces, reference values per material, texture limits,
  emissive for lights, and a checklist.

### Design history and restore

- `design_versions` (migration `0012`) holds scene snapshots.
- A new design starts with a "created" entry.
- Autosaves within **5 minutes** of the newest autosave entry update that entry, so a burst of
  editing becomes one entry.
- Restoring a snapshot first records the current state ("before_restore"), then saves the
  snapshot as a new revision (with the usual revision check) and records "restore". A restore can
  therefore be undone from the history.
- Accepting an AI design records "ai_accept".
- The newest **50** entries are kept per design.
- Previewing a snapshot shows it on the plan read-only, using the preview mode built for the
  assistant (Sprint 11).

### Sharing and copies

- Shared pages (`/s/{token}`, and `/s/{token}/tour`) render without signing in.
- **Their Open Graph image is generated on the server**: the plan from above at true scale, with
  furniture footprints from the catalog sizes, plus the home's name and counts (`next/og`).
- Title and description go in Open Graph and Twitter tags. Pages stay `noindex`: a link is public
  but unlisted.
- **Duplicate** copies a design within its home ("<name> (copy)").
- **Copy to my homes** on a shared design creates a new home (`source = shared`) for the
  signed-in visitor; a signed-out visitor is sent to sign in first. Placeholders of the original
  owner's own items stay as blocks of the same size, but lose the link to that owner's private
  library.
- **Favourites**:
  - a heart on product cards and pages
  - saved products listed on the account page, as store cards (the cheapest option in stock)
  - published products only, private to the shopper

### Load time

- The 3D view marks itself ready (`data-ready`) on the first frame drawn once every item's
  product data has arrived. The e2e test loads a shared, furnished 6-room sample design in a
  fresh browser context, throttled to 4G (9 Mbps down, 1.5 Mbps up, 150 ms latency), and requires
  ready in under 6 s.
- Measured: **about 3.0 s** (3 runs: 2961–2995 ms) against the production build in Docker.

### Deferred (optional in the plan)

- Server-side HD renders (headless Blender): a GPU and Blender image in the deployment, which is
  deferred under the local-only scope (Q25).
- AR quick look / WebXR for one product.

## Consequences

- Realism sign-off needs a person: `REFERENCE_SCENES=1` renders 10 sample homes at high quality,
  in the 3D view and the tour, to `apps/web/reference-scenes/` for review.
- The high preset costs a post-processing pass, so phones never get it automatically.
