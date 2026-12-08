# ADR 0012: Furnishing, fit checks and the 3D view

- Status: accepted
- Date: 2026-12-08
- Sprint: 7

## Decisions

### One scene, two views

- The 2D editor (Konva) and the 3D view (React Three Fiber) both render the **same scene from the
  planner store**. There is no separate 3D state, so the split view is always in sync and every
  3D edit goes through the same undoable commands.
- New commands: `addItem`, `moveItem`, `rotateItem`, `deleteItem`, `setItemLocked`,
  `swapVariant`, `setRoomFloor`, `setWallMaterial`.
  - Positions are rounded to whole millimetres; rotations are normalised to 0–360°.
  - A locked item cannot be moved, rotated or deleted. It can still be unlocked, and its variant
    can be swapped.
- `scene-schema` gains an optional `material` on walls. The change is additive, so
  `schemaVersion` stays 1 and no migration is needed.

### Catalog data in the planner

- The scene stores only `variantId`. Sizes, placement rule, price, stock and model URLs come from
  a new public endpoint, `GET /v1/products/variants?ids=` (published products only, at most 200
  ids per call). The web app caches the answers per page.
  - Unpublished or deleted variants are reported as missing and listed as "No longer available".
- The **placement rule** is the product's own rule if it has one, otherwise its category's.

### Placement rules (`apps/web/src/planner/placement.ts`)

- **floor**: the item stands on the floor.
  - Dropped within 15 cm of a wall, it snaps flush to the wall's inner face, back to the wall.
  - It snaps edge-to-edge to another item within 6 cm.
  - Holding Alt while dragging turns snapping off.
- **wall**: the item is mounted on the nearest wall, facing the room, at 1.20 m (lower if the
  ceiling requires it).
- **ceiling**: the item hangs from the ceiling.
- **on_surface**: the item sits on top of the highest item underneath it, or on the floor if
  there is none.

### Fit checks (`packages/geometry/src/fit.ts`)

- Footprints are rotated rectangles. Overlap is tested with the separating-axis test.
- Warnings:
  - `wall_collision`: the item overlaps a wall. A wall item ignores its own wall.
  - `item_collision`: the item overlaps another item. Rugs (30 mm tall or less) are ignored, and
    so are items stacked above one another.
  - `blocks_door`: the item is inside a door's swing.
  - `blocks_walkway`: the item blocks the 800 mm walkway in front of a door.
  - `too_tall`: the item is taller than the ceiling allows.
  - `covers_window`: a wall item covers a window.
  - `outside_room`: the item is outside every room.
- The checks are shared code, so the server can run the same checks later (Sprint 10's solver
  must agree with them).
- Fix found while writing the tests: Sprint 6 drew the door swing arc on the wrong side. An "in"
  door now opens towards the wall's normal (−dz, dx), which is the room side for walls drawn
  clockwise on screen.

### 3D view

- Walls are built as boxes around their openings (no CSG). Floors and ceilings are shape
  geometry.
- **Cutaway**: a wall whose line separates the camera from the plan's centre is cut down to
  30 cm. The rooms stay visible from any orbit angle, and the cut is re-evaluated as the camera
  moves.
- Models load through drei `<Detailed>` with the asset pipeline's three LODs, at 0, 6 and 14 m.
  A product without a model renders as a box of its exact size. The pipeline has already
  normalised models to the declared size, origin at bottom-centre, facing +Z, so no scaling
  happens in the browser.
- Test hooks:
  - `__project(mm)` on the 3D container maps a scene point to screen pixels, so e2e tests can
    click exact points.
  - `?fps=1` turns on an FPS probe, written to `data-fps`.

### Design to cart and sharing

- `GET /v1/designs/:id/bom` aggregates the design's items by variant and re-reads price and
  stock live. Each line has a status: `in_stock`, `insufficient_stock`, `out_of_stock` or
  `unavailable`.
- "Add whole design to cart" does three things in order:
  1. saves the design immediately, without waiting for autosave
  2. reads the bill of materials
  3. adds the `in_stock` lines with the existing bulk cart endpoint, and reports any skipped
     lines
- A **share link** is an unguessable random token (18 bytes, base64url) stored on the design.
  `GET /v1/shared/:token` needs no login and returns the scene read-only. Stopping sharing clears
  the token, so the old link returns 404.

## Consequences

- The 60 fps target with 50 items has to be checked by hand on real hardware. Headless Chromium
  uses software GL, so the e2e test only checks that 50 items render and that frames keep coming.
- The "fits in this room" filter uses the room's bounding box (longer side as the maximum width,
  shorter side as the maximum depth). It does not test a free spot, which comes with the Sprint 11
  "fits here" suggestions.
