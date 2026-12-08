# ADR 0011: 2D plan editor: commands, snapshots, room detection and saving

- Status: accepted
- Date: 2026-12-08
- Sprint: 6

## Decisions

### Editing model

- **Every edit is a pure `Command` → new scene** (`apps/web/src/planner/commands.ts`). The commands
  are:
  - walls: `addWalls`, `updateWall` (length/thickness), `moveVertex`, `deleteWall`
  - doors and windows: `addOpening`, `updateOpening`, `deleteOpening`
  - floor: `updateRoom`, `setCeilingHeight`
- After every command the floor is **normalised**:
  - walls shorter than 10 cm are dropped
  - openings on deleted walls are removed
  - openings that no longer fit are re-placed, or removed if impossible
  - opening heights are clamped to the ceiling
  - **rooms are re-detected from the walls**, keeping each room's id, name and type
- **Undo/redo keeps immutable snapshots** (`history.ts`), as section 2 allows ("command pattern
  over the scene store, or Immer patches"). Unchanged walls and floors are shared between
  snapshots, so memory stays small; the history is capped at 200. Every command type has an
  undo/redo test.
- Changing a wall's length keeps point `a` and moves `b` **together with every wall joined at
  `b`**, so rooms stay closed.

### Rooms come from walls

- `packages/geometry/rooms.ts` builds a planar graph of wall **centrelines**:
  - walls are split at T-junctions and crossings
  - dangling walls are pruned
  - faces are traced by always turning clockwise; bounded faces come out counter-clockwise
    (positive area), and slivers under 0.25 m² are dropped
- Room area is the area **inside the centreline polygon**. That is what the plan acceptance test
  asks for: walls drawn as 4.20 × 3.60 m give 15.12 m². Net floor area (minus half the wall
  thickness) can be added later as a separate figure.
- When walls change, room metadata is carried across by matching each old room's centroid to the
  new polygon that contains it.
- The same code builds the 17 **sample plans**. Samples are described as room rectangles plus
  doors and windows; walls are derived (shared edges become one 100 mm interior wall, the rest
  200 mm exterior), and tests check that every specified room is re-detected with its exact area.

### Interaction

- Konva canvas drawn in world millimetres. The stage scale is px per mm, and strokes are
  scale-independent.
- **Snapping:** to existing corners (12 px), then to 0/45/90°. Shift turns angle snapping off.
  Lengths snap to 10 mm and free points to a 10 mm grid.
- **Typed lengths:** while drawing walls, digits typed anywhere go to the length box, and Enter
  places the wall in the pointer's (snapped) direction. A window-level listener means the canvas
  never needs focus. Lengths are shown and entered in cm or inches; storage stays in mm.
- **Tools** (shortcut keys): select (V), wall chain (W), rectangle room (R), door (D),
  window (N). Doors and windows preview on the nearest wall and are centred where clicked.
- The canvas exposes its view transform (`data-scale`, `data-ox`, `data-oy`), so e2e tests click
  exact millimetre positions.

### Saving

- **Autosave** runs 800 ms after the last change. While a save is in flight, further edits queue
  exactly one more save, and the page warns before you leave with unsaved changes.
- **Optimistic locking:** `PUT /v1/designs/{id}/scene` carries `baseRevision`. A save based on an
  old revision returns 409 `REVISION_CONFLICT`, and the editor stops autosaving and offers a
  reload. Two tabs therefore never silently overwrite each other.
- Every save is validated by `packages/scene-schema` on the server (400 `SCENE_INVALID` with
  paths). The JSON body limit is raised to 2 MB for large homes.

## Consequences

- Multi-floor editing is not exposed in the UI yet: the scene supports it, and the editor edits
  floor 0.
- Curved walls are not supported (straight segments only).
