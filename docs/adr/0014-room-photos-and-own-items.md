# ADR 0014: Room from photos, and shoppers' own items

- Status: accepted
- Date: 2026-12-09
- Sprint: 9

## Context

Sprint 9 turns photos of a real room into a true-scale room the shopper can furnish. The plan
suggests:

- per-photo depth and room-layout models
- segmentation of windows, doors and furniture
- a vision LLM describing the style

This machine has no GPU and no Anthropic credentials, and the acceptance target is concrete: a
rectangular room photographed from 4 corners must come out within ±5 % after calibration.

The product owner also decided (2026-12-09) that shoppers can add furniture they already own,
alongside the admin-managed catalog (Q19). Sprint 9 needs exactly that for "items to keep".

## Decisions

### Geometry first: vanishing points, corner taps and one measurement

Monocular depth models give relative depth with errors well above 5 %, and they need a GPU to be
quick. Room geometry offers something stronger: walls, floor-tile lines and door and window
frames run along three perpendicular directions ("Manhattan" rooms).

1. **Camera per photo** (`vanishing.py`, CPU, about 0.2 s):
   - Line segments are found with the OpenCV LSD detector.
   - Several candidates for the vertical vanishing point come from RANSAC. A candidate must lie far
     away and roughly straight up or down; receding floor lines also look steep in a downward photo
     and would otherwise win.
   - A vectorised grid search over focal length and yaw scores the two horizontal vanishing points.
   - **Levenberg–Marquardt refinement** of focal length and rotation fits all three line families
     at once, with a trust region.
   - The EXIF 35 mm-equivalent focal length is a weak prior.
   - Joint refinement cut the camera error from several degrees to under 0.1°, and focal error to
     about 0.1 %.
   - The fraction of line length explained becomes the photo's **confidence**.
2. **Corners from the user**:
   - In each photo the user taps the floor corners of the wall, left to right, and optionally one
     ceiling corner above a floor corner.
   - This is more reliable than automatic boundary detection, where furniture hides the
     floor-wall line.
3. **Reconstruction** (`room_geometry.py`, mirrored in `packages/geometry/photo-room.ts` and
   checked against the same fixture):
   - Taps are cast onto the floor plane (units of camera height).
   - A ceiling tap gives the ceiling height and puts every photo in one unit. Without one, the
     photos are assumed to be taken at the same height, and a warning is shown.
   - **Guided capture fixes the wall order**: photos are taken turning clockwise, one per wall, so
     walls 0 and 2 give the width and walls 1 and 3 the depth.
   - When two photos measure the same wall direction, a photo whose camera fits clearly worse is
     dropped (`photo_ignored`).
   - **One real measurement** sets the scale: a wall length, or the ceiling height.
4. The room is created as a rectangle with 100 mm walls, the room type, and the **style profile**.
   Windows and doors are added in the editor.

Non-rectangular rooms are out of scope here. The user edits the walls in the editor, or uploads a
floor plan (Sprint 8).

### Style profile

- `ClaudeStyleReader` sends up to 6 downscaled photos to `claude-opus-5-5`:
  - effort `low`
  - structured output: summary, styles (from a fixed list), colours, materials, existing items
  - refusal fallbacks on
  - photos are untrusted: the prompt says so, and the output is trimmed and capped
- Without credentials, the shopper writes the profile. It is always shown and editable before
  saving, and stored on the room (`rooms[].style`, an optional field: additive, `schemaVersion`
  stays 1).
- Items Claude lists as existing can be added to "Furniture to keep" with one click.

### Shoppers' own items ("My items")

- The scene stores own items as `items[].custom` (name, W × D × H mm, placement, colour,
  `ownItemId`), as an alternative to `variantId`; the schema requires exactly one of the two. The
  size is kept in the scene, so shared links render it without access to the owner's library, and
  deleting a library item never breaks a design. The change is additive, so `schemaVersion` stays 1.
- Library: `own_items` table, `/v1/my-items`, private to the owner, at most 200, optional photo.
- Own items are true-scale blocks in 2D and 3D and count in fit checks. They are excluded from
  prices, the bill of materials and the cart, and cannot be swapped.
- "Furniture to keep" from photos is saved to the library and placed in the room.

### API

- AI job type `room_reconstruction`:
  - `POST /v1/ai-jobs/room-photos` (1–6 photos, ≤ 15 MB each, magic-byte check)
  - the worker calls the vision service's `/internal/analyze-room-photos` (multipart, NDJSON
    progress)
  - the per-photo processed images go to private storage (`GET /v1/ai-jobs/{id}/photos/{n}`)
  - the result is validated with zod
- Migration `0009` adds `input_keys` and `output_keys` to `ai_jobs`.
- `POST /v1/ai-jobs/{id}/accept-room` validates the taps and the measurement with zod, rebuilds the
  room with the shared geometry (the same function as the browser preview), and creates the home
  (source `photos`).

## Evaluation

`services/vision/evals/room_photos.py` renders 40 synthetic rectangular rooms by ray-casting:

- 2.8–6 × 3–7 m, ceilings 2.5–3 m
- tiles, skirting, a door and a window frame
- photo noise and blur
- phone-like lenses of 70–110°

Each room is photographed from near each corner, with simulated taps (±2 px).

| Metric (40 rooms)           | Calibrated by a wall | Calibrated by the ceiling |
| --------------------------- | -------------------- | ------------------------- |
| Rooms within ±5 % (target)  | **97.5 %**           | **97.5 %**                |
| Median error                | 0.4 %                | 0.6 %                     |
| Worst room                  | 6.1 %                | 5.3 %                     |
| Focal length error (median) | 0.1 %                |                           |

CI runs 15 rooms and fails below 90 %. **Real photos are harder**: clutter, curtains, wide-lens
distortion (not modelled), and rooms that are not quite rectangular. Q20 asks for a real-photo
test set.

## Consequences

- No GPU is needed for this sprint.
- The shopper does a little work: four photos and a few taps. In return the result is checkable,
  and the room preview updates live as they tap.
- Window, door and furniture segmentation from photos is not done. Claude's list of existing
  items, and the editor, cover it for now.
