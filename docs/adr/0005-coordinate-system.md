# ADR 0005: Scene coordinate system and units

- Status: accepted
- Date: 2026-12-06
- Sprint: 0

## Context

The 2D editor (Konva), the 3D viewer (Three.js), NestJS and Python all read the same scene
JSON. The plan fixes the units (integer mm in storage, 1 unit = 1 m in 3D). It does not say
how 2D plan axes map to 3D axes. Getting that wrong mirrors or rotates every design.

## Decision

- **Storage:** integer millimetres for every length. Rotations are degrees in `[0, 360)`.
- **3D world:** Three.js default, right-handed, **+Y up**, 1 unit = 1 metre.
- **2D plan points** are `[x, z]`: plan x is world x, and plan "y" (down the screen in the top
  view) is world **z**. The floor is the plane y = 0.
- **Item `pos`** is `[x, y, z]` in mm. `y` is the elevation of the item's origin, which sits at
  the **bottom centre** of the model (plan section 4, rule 2). Floor items have `y = 0`.
- **Item `rotY`** is the counter-clockwise rotation in degrees around +Y, seen from above.
  Models face +Z at `rotY = 0`.
- **Conversion** between mm and m happens only in `packages/geometry` (`mmToM`, `mToMm`,
  `planToWorld`), and in its Python mirror `services/ai/src/homecraft_ai/units.py`. Both are
  tested against the same JSON fixtures.
- **Rounding** of mm values is half away from zero in both languages. Python's built-in
  `round()` uses banker's rounding and must not be used for lengths.

## Consequences

- The top view looks down −Y, with +X to the right and +Z down the screen. In the browser this
  matches the Konva canvas axes, so the 2D editor needs no flip.
- Any code that converts units outside `packages/geometry` fails review (rule 1).
