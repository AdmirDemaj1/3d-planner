"""Room-from-photos evaluation (Sprint 9).

    uv run python evals/room_photos.py [--rooms 40] [--out <json path>]

Each synthetic rectangular room (2.8–6 × 3–7 m, ceiling 2.5–3 m) is photographed once from near
each corner, towards the far wall (one photo per wall, phone at chest height, main or wide lens).
The camera is estimated from each image; the user's corner taps are simulated with ±2 px noise.

Acceptance (plan): after calibration, the reconstructed room is within ±5 % of the real
dimensions. Two calibrations are measured:
- "wall": the user enters the length of wall 0; the error is on the other wall direction.
- "ceiling": the user enters the ceiling height; the error is on both wall directions.
No Anthropic API calls are made.
"""

from __future__ import annotations

import argparse
import json
import random
import statistics
import sys
from pathlib import Path

from homecraft_vision.room_geometry import PhotoClicks, ReconstructionError, reconstruct
from homecraft_vision.synthetic_room import corner_photos
from homecraft_vision.vanishing import CameraError, estimate_camera

TOLERANCE = 0.05


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rooms", type=int, default=40)
    parser.add_argument("--out", type=Path, default=Path("evals/results/room_photos.json"))
    args = parser.parse_args()
    rng = random.Random(11)
    wall_errors: list[float] = []
    ceiling_errors: list[float] = []
    focal_errors: list[float] = []
    failures: list[dict[str, object]] = []
    for seed in range(1, args.rooms + 1):
        (width, depth, height), photos = corner_photos(seed)
        clicks: list[PhotoClicks] = []
        for p in photos:
            if len(p.floor_corners) < 2:
                continue  # the user would retake this photo; here it is skipped
            try:
                est = estimate_camera(p.image)
            except CameraError as error:
                failures.append({"seed": seed, "error": error.code})
                continue
            focal_errors.append(abs(est.camera.f / p.camera.f - 1))
            jitter = lambda q: (q[0] + rng.uniform(-2, 2), q[1] + rng.uniform(-2, 2))  # noqa: E731
            ceiling = (p.ceiling[0], jitter(p.ceiling[1])) if p.ceiling else None
            clicks.append(
                PhotoClicks(
                    est.camera,
                    [jitter(q) for q in p.floor_corners],
                    p.wall,
                    ceiling,
                    est.confidence,
                )
            )
        try:
            by_wall = reconstruct(clicks, "wall_length", width, wall=0)
            wall_errors.append(abs(by_wall.depth_mm / depth - 1))
            if any(c.ceiling for c in clicks):
                by_ceiling = reconstruct(clicks, "ceiling_height", height)
                ceiling_errors.append(
                    max(abs(by_ceiling.width_mm / width - 1), abs(by_ceiling.depth_mm / depth - 1))
                )
        except ReconstructionError as error:
            failures.append({"seed": seed, "error": error.code})

    def summary(errors: list[float]) -> dict[str, float | int | None]:
        return {
            "rooms": len(errors),
            "median_error": round(statistics.median(errors), 4) if errors else None,
            "max_error": round(max(errors), 4) if errors else None,
            "within_5pct": round(sum(e <= TOLERANCE for e in errors) / len(errors), 4)
            if errors
            else None,
        }

    report = {
        "rooms": args.rooms,
        "calibrated_by_wall": summary(wall_errors),
        "calibrated_by_ceiling": summary(ceiling_errors),
        "focal_length_error_median": round(statistics.median(focal_errors), 4)
        if focal_errors
        else None,
        "failures": failures,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    ok = report["calibrated_by_wall"]["within_5pct"]
    return 0 if isinstance(ok, float) and ok >= 0.9 else 1


if __name__ == "__main__":
    sys.exit(main())
