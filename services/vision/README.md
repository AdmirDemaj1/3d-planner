# services/vision

Python service for floor plan recognition (Sprint 8) and, from Sprint 9, room photo
reconstruction. Like `services/ai`, only the NestJS API calls it (rule 3), with the shared
`AI_SERVICE_TOKEN`.

## Floor plan recognition

`POST /internal/recognize-plan` takes the raw PNG, JPEG or PDF bytes. It answers with NDJSON:
progress lines, then one `result` line (or an `error` line). The result is in pixels of the
processed image, which is returned with it; millimetres come only after calibration, in
`packages/geometry` (`planFromPixels`).

Pipeline (see [ADR 0013](../../docs/adr/0013-plan-recognition.md)):

1. PDF page 1 → image (pypdfium2), working size, deskew, crop.
2. Walls with OpenCV: wall thickness from stroke widths, thin lines removed, horizontal and
   vertical walls split, collinear pieces merged across door and window gaps, junctions snapped.
   Diagonal walls are found with low confidence.
3. Openings: window symbols inside a gap make a window; otherwise a door, whose swing side and
   hinge come from the arc and leaf.
4. Rooms: closed faces of the wall graph (shapely), same rule as the editor.
5. Claude (optional) reads room labels and dimension text. Dimension spans are snapped to walls to
   propose the scale (mm per px) with a confidence. Without `ANTHROPIC_API_KEY` this step is
   skipped and the user calibrates by hand.

## Room from photos (Sprint 9)

`POST /internal/analyze-room-photos` takes multipart `photos` (1–6 of one room, one per wall,
taken turning clockwise). For each photo it returns the camera (focal length and orientation, from
vanishing points), with a confidence and the processed image. It also returns an optional style
profile written by Claude.

The room itself is built when the user taps corners and gives one measurement, using
`room_geometry.py`, which is mirrored in `packages/geometry/photo-room.ts`. See
[ADR 0014](../../docs/adr/0014-room-photos-and-own-items.md).

    uv run python evals/room_photos.py   # 40 rendered rooms; target ≥ 90 % within ±5 %

## Development

    uv sync
    uv run pytest
    uv run ruff check . && uv run ruff format --check . && uv run mypy
    uv run uvicorn homecraft_vision.main:app --port 8001 --reload

## Evaluation

    uv run python evals/plan_recognition.py

This runs 120 synthetic labelled plans (exact ground truth, with scan noise, rotation and JPEG
artefacts) and reports wall recall and precision, room count accuracy and opening recall. A
second pass, with a simulated reader, reports the accuracy of the scale estimate. CI fails below
0.85 wall recall. Results: `evals/results/plan_recognition.json`.
