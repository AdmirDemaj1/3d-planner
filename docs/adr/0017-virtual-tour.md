# ADR 0017: The virtual tour (physics, avatar, lighting)

- Status: accepted
- Date: 2026-12-09
- Sprint: 12

## Context

Sprint 12: the shopper walks through the designed home as a person at real eye height. The
acceptance:

- the person cannot pass through walls or furniture
- they pass a 70 cm gap between furniture but are blocked by a 40 cm one
- 30+ fps on a recent mid-range phone for a 3-room apartment

Plan section 2 names Rapier through `@react-three/rapier` and a rigged human model with idle and
walk animations.

## Decisions

### Rapier directly, in a plain module

- `src/tour/physics.ts` uses `@dimforge/rapier3d-compat` (WebAssembly, loaded once on demand), not
  the `@react-three/rapier` wrapper. The same code then runs in the browser and in Vitest: the
  acceptance gaps are **deterministic unit tests**, not only a WebGL e2e test, which runs at an
  uneven frame rate headless.
- **The person** is a kinematic capsule 1.75 m tall and 50 cm across, moved by Rapier's
  `KinematicCharacterController` with sliding. 50 cm passes a 70 cm gap and cannot enter a 40 cm
  one.
  - Walking speed is 1.4 m/s and running (Shift) 3 m/s.
  - A long frame is capped at 0.1 s so the person never tunnels through a wall.
- **Colliders come from the scene**:
  - walls are split around openings by the 3D view's own `wallPieces`: doorways are open; the wall
    under a window is solid
  - every item is an oriented box at its true size
  - rugs (≤ 4 cm) and anything entirely above head height (pendants) are left out
- **One flat level.** There is no gravity and no ground contact. Gravity pushed the capsule a few
  millimetres into the ground slab and the controller then stalled on some frames, and nothing in
  a single-level home needs it. Stairs and multiple floors wait until the planner edits more than
  one floor (it only edits `floors[0]`).
- Teleporting (room buttons, the minimap, the start position) goes to the free standing spot
  nearest the target, using a shape-overlap query.
- The third-person camera is pulled in front of any wall behind the person with a ray cast.

### A procedural person instead of a rigged model

- The third-person figure is built from primitives: legs, torso, arms, neck and head, 1.75 m to
  the top of the head. A walk cycle is driven by the measured speed, with a slight idle sway.
- Reasons:
  - no licensed asset or loader is needed
  - it costs nothing to load on phones
  - its height is exact, which is its purpose (scale)
- A rigged glTF can replace it later behind the same component (open question Q23).

### Doors, light and interaction

- Door leaves swing along the same arc the plan draws (`doorSwingArc`), or slide. They open when
  the person comes within 1.7 m. A leaf is not a collider: only an approaching person sees it
  closed.
- Lighting presets: day, evening and night.
  - Day: a sun with shadows (desktop) and a sky-coloured background, with window glass lit by the
    sky colour.
  - Evening and night: **catalog lights emit light**. Each item in the `lighting` category gets a
    point light at its bulb (pendants at their bottom, lamps near their top), up to 8.
  - A room without a catalog light gets its ordinary ceiling light, so it is not black.
  - The plan's "environment map per window direction" is simplified to the sky colour per preset.
    A per-window HDR environment would need assets and render cost for little gain on phones.
- Clicking an item (a click, not a drag to look) opens its product card: title, size, price,
  **Add to cart**, view product. The shopper's own items show "not for sale".
- Controls:
  - desktop: WASD or the arrow keys, Q/E or ←/→ to turn, drag to look, Shift to run
  - touch: a virtual joystick and drag to look
- Also: eye height from 1.20 to 1.95 m (default 1.60), a minimap from the plan (click a room to go
  there), and a screenshot (PNG) of the current view.
- Routes:
  - `/planner/{designId}/tour` (the owner; **Start tour** in the editor saves first)
  - `/s/{token}/tour` (shared links, no sign-in)

### Performance

- On touch devices: no shadow maps, no MSAA, device pixel ratio up to 1.25, and point lights
  without shadows.
- Walls and items are the same meshes as the 3D view (models with LODs, or boxes).
- `?fps=1` shows the frame rate.
- **30 fps on a mid-range phone cannot be measured headless** (software WebGL). It is a manual
  check, like Sprint 7's 60 fps.

## Consequences

- 9 physics unit tests:
  - 70 cm passes (also off-centre), 40 cm blocks
  - walls, with sliding along them
  - doorway open, window solid
  - rug and pendant skipped, a rotated sofa blocks
  - teleport finds a free spot
  - ray clearance
  - heading
- The full-stack e2e test drives the real page: gaps, walls, a door, teleports, the item card and
  cart, modes, night, the screenshot, the shared link and the joystick.
- Multi-floor tours, stairs and a rigged avatar are deferred (Q23).
