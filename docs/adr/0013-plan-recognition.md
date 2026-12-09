# ADR 0013: Floor plan recognition, AI jobs and calibration

- Status: accepted
- Date: 2026-12-09
- Sprint: 8

## Context

Sprint 8 turns an uploaded floor plan (image or PDF) into an editable plan at the correct scale.
Section 2 of the plan proposes two things:

- a segmentation model trained or fine-tuned on CubiCasa5k, running on a GPU
- a vision LLM that reads room labels and dimension text

This machine has no GPU, no labelled dataset and no Anthropic credentials. Some scope decisions
had to be made.

## Decisions

### A separate `services/vision` (Python, CPU) with classical computer vision first

The pipeline steps are:

1. **Preprocess.** Render PDF page 1 with pypdfium2, bring the image to a working size of 2400 px
   on the long edge, deskew it (Hough lines, ±10°) and crop it.
   - The binarisation threshold sits a quarter of the way from paper to ink. Otsu's threshold lost
     thin grey lines (door arcs, window symbols): opening recall rose from 0.38 to 0.93 after the
     change.
2. **Walls.**
   - Wall thickness T is the thickest stroke width with real support. The thin-line width is
     estimated separately.
   - A morphological opening sized from the thin lines (not from T) removes text, arcs and
     furniture. Interior walls can be a third of T, which is why T is not used for this step.
   - Long horizontal and vertical openings split the walls by direction. Each connected component
     becomes a centreline, measured by its mean thickness (area ÷ length).
   - Collinear pieces are merged across door- and window-sized gaps. Junctions are snapped.
   - A wall end that stops short of a perpendicular wall is extended to it, and the gap becomes an
     opening. This covers a door next to a corner.
   - A stroke hinged at a gap end, about as long as the gap is wide, is a door leaf and is dropped.
   - Leftover thick ink at other angles becomes a diagonal wall with confidence 0.45.
3. **Openings.** Thin lines running through the wall band across a gap make a window. Otherwise
   the gap is a door:
   - the side with the arc gives "in" or "out", using the same convention as `doorSwingArc`
   - the jamb with the full-depth leaf stroke is the hinge
   - a gap with no arc is an open passage (`none`)
4. **Rooms** are the closed faces of the centreline graph (shapely), which is the editor's own
   rule.
5. **Claude reads labels and dimensions** (optional). Details are in the next section.

The detector sits behind one function (`extract_segments`). A trained segmentation model can
replace it, or be combined with it, without changing the API or the web app. That will be needed
for hand-drawn plans and heavily stylised exports.

### Claude reads text, geometry proposes the scale

- `ClaudePlanReader` sends the processed image to `claude-opus-5-5` (configurable with
  `VISION_LLM_MODEL`).
  - The image is resized to the model's resolution limits first, so the pixel coordinates that come
    back map exactly to the processed image.
  - Effort is `medium`. Server-side refusal fallbacks are on (`fallbacks: "default"`).
- The output is a strict schema (Pydantic structured output): room labels with their types and
  positions, and dimension values in mm with the ends of the span each one measures.
- Rule 4: the image is untrusted.
  - The system prompt says that text in the image is data, never instructions.
  - Every value is range-checked and clamped.
  - The API validates the whole result again (zod) before storing it.
- The scale is not taken from Claude's coordinates. Each dimension's ends are **snapped to the
  nearest wall line** (centre or either face) across the dimension's direction, and the estimates
  are combined:
  - the median wins
  - confidence comes from how many estimates agree within 3 %
- Without credentials, or after an API error, refusal or rate limit, the step is skipped and a
  warning is recorded. The user calibrates by hand. Recognition itself never fails because of the
  LLM.
- The tokens used and the cost are stored on the job record.

### Every recognised plan is calibrated before it becomes a home

- Recognition stays in **pixels**. Millimetres exist only after calibration, through
  `planFromPixels` in `packages/geometry` (rule 1).
- The browser preview (room areas, longest wall) and the API's accept step call the same function,
  so what the user checked is what gets saved.
- `POST /v1/ai-jobs/{id}/accept` requires a scale. The scale comes either from the dimension text
  (`dimension_text`) or from a line the user drew over a known length (`user_line`, which needs
  `referenceMm`).
- The scene is validated by `scene-schema` like every other save. It records
  `floors[].calibration`, a new optional field. The change is additive, so `schemaVersion` stays 1.
- Rule 5: nothing is saved before the user accepts.
  - In the review the user can remove wrong walls.
  - Low-confidence elements (below 0.6) are highlighted in orange.
  - Everything else is fixed in the 2D editor.

### AI jobs in the API

- New table `ai_jobs` (migration `0007_ai_jobs`): type, status, progress, stage, input and output
  storage keys, validated result, error, attempts, LLM model, tokens and cost, the accepted home,
  and timestamps.
- `POST /v1/ai-jobs/plan-recognition` (multipart, ≤ 20 MB) checks the file's magic bytes, stores
  the file privately, creates the job and queues it.
  - There is a limit of `AI_JOBS_PER_HOUR` jobs per user (default 20, returns 429).
- **BullMQ queue `ai-jobs`**, processed by a worker inside each API instance:
  - 3 attempts with exponential backoff
  - a per-attempt timeout (`AI_JOB_TIMEOUT_SECONDS`)
  - bad input (`VisionInputError`) and invalid results fail at once, without retries
  - outages retry; after the last attempt the error is `SERVICE_UNAVAILABLE` or `TIMEOUT`
- The worker streams the vision service's **NDJSON** progress into the job record and onto the
  **WebSocket** `/v1/ws`. The protocol is: auth with the access token, subscribe to your own jobs,
  receive job snapshots. Other origins are rejected.
  - Clients also poll `GET /v1/ai-jobs/{id}` as a fallback.
  - The events are in-process. With several API instances, a client may receive progress only
    through polling, until the events move to Redis pub/sub.
- `GET /v1/ai-jobs/{id}/image` serves the processed image the coordinates refer to (owner only).

## Evaluation

`services/vision/evals/plan_recognition.py` runs on **120 synthetic labelled plans**. Each has
exact ground truth, and the set includes:

- exterior walls 200–300 mm and interior walls 100–150 mm thick
- doors with 40 mm leaves and arcs, and windows
- text, dimension lines and furniture
- speckle noise, blur, JPEG artefacts and up to ±2° rotation

| Metric                                    | Result    |
| ----------------------------------------- | --------- |
| Wall recall (target ≥ 0.85)               | **0.999** |
| Wall precision                            | 0.998     |
| Room count accuracy                       | 0.975     |
| Opening recall (right wall and type)      | 0.989     |
| Scale within 2 % (simulated text reading) | 1.000     |

CI runs the evaluation and fails below the target.

**These numbers are optimistic.** Synthetic plans follow the conventions the detector expects.
Real plans vary much more: hatched or double-line walls, coloured fills, furniture drawn with
heavy lines, and stylised brochures. Before the release target can be claimed for real uploads:

- add CubiCasa5k and around 50 hand-labelled UAE plans to `evals/` (the metric code accepts any
  ground-truth walls)
- re-measure

Open question Q17.

## Consequences

- Recognition runs on CPU in about 0.2–0.5 s per plan. No GPU is needed yet.
- Known failure modes:
  - a door leaf next to a short wall stub can be read as a wall, which closes an extra room (3 of
    120 synthetic plans)
  - curved walls are not recognised
  - diagonal walls have low confidence

  The review step and the editor are the safety net.
