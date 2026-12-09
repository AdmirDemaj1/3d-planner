"""Floor plan recognition evaluation (Sprint 8).

    uv run python evals/plan_recognition.py [--plans 120] [--out <json path>]

Runs the pipeline on a fixed set of synthetic labelled plans and prints wall recall/precision,
room count accuracy and opening recall. A second pass feeds the dimension annotations through a
simulated reader (ends jittered by ±1.5 % of the span, as Claude's coordinates are approximate)
to measure the scale estimate. No Anthropic API calls are made.

The release target from the plan is wall recall ≥ 0.85.
"""

from __future__ import annotations

import argparse
import json
import random
import statistics
import sys
from pathlib import Path

from homecraft_vision.evaluation import run
from homecraft_vision.llm import NoReader, Reading
from homecraft_vision.models import RecognizedPlan
from homecraft_vision.pipeline import recognize
from homecraft_vision.raster import Gray
from homecraft_vision.synthetic import SyntheticPlan, generate

TARGET_WALL_RECALL = 0.85


def recognize_once(data: bytes, reader: object = None) -> RecognizedPlan:
    for event in recognize(data, reader or NoReader()):  # type: ignore[arg-type]
        if isinstance(event, RecognizedPlan):
            return event
    raise RuntimeError("no result")


class SimulatedReader:
    """Returns the plan's true dimension annotations, mapped into the processed image, with
    jittered ends. Stands in for Claude so the scale logic can be measured offline."""

    def __init__(self, plan: SyntheticPlan, rng: random.Random) -> None:
        self.plan = plan
        self.rng = rng
        self.transform: list[list[float]] | None = None

    def read(self, gray: Gray) -> Reading:
        assert self.transform is not None
        m = self.transform

        def px(p: tuple[float, float]) -> tuple[float, float]:
            x, y = self.plan.to_px(p)
            return m[0][0] * x + m[0][1] * y + m[0][2], m[1][0] * x + m[1][1] * y + m[1][2]

        dims = []
        for value, a, b in self.plan.dimensions:
            pa, pb = px(a), px(b)
            span = ((pb[0] - pa[0]) ** 2 + (pb[1] - pa[1]) ** 2) ** 0.5
            j = [self.rng.uniform(-0.015, 0.015) * span for _ in range(4)]
            dims.append(
                (
                    f"{value / 1000:.2f}",
                    value,
                    (pa[0] + j[0], pa[1] + j[1]),
                    (pb[0] + j[2], pb[1] + j[3]),
                )
            )
        return Reading([], dims, None)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--plans", type=int, default=120)
    parser.add_argument("--out", type=Path, default=Path("evals/results/plan_recognition.json"))
    args = parser.parse_args()
    seeds = list(range(1, args.plans + 1))

    summary, scores = run(seeds, recognize_once, generate)

    # Scale: run again with the simulated reader (needs the transform of the first pass).
    errors: list[float] = []
    rng = random.Random(7)
    for seed in seeds:
        plan = generate(seed)
        first = recognize_once(plan.png)
        reader = SimulatedReader(plan, rng)
        reader.transform = first.source_transform
        result = recognize_once(plan.png, reader)
        if result.scale:
            m = first.source_transform
            processed_per_uploaded = (m[0][0] ** 2 + m[1][0] ** 2) ** 0.5
            true_mm_per_px = plan.mm_per_px / processed_per_uploaded
            errors.append(abs(result.scale.mm_per_px - true_mm_per_px) / true_mm_per_px)

    report = {
        **summary.as_dict(),
        "scale_estimated": len(errors),
        "scale_error_median": round(statistics.median(errors), 4) if errors else None,
        "scale_within_2pct": round(sum(e <= 0.02 for e in errors) / max(len(errors), 1), 4),
        "target_wall_recall": TARGET_WALL_RECALL,
        "worst": sorted(
            (
                {
                    "seed": seeds[i],
                    "wall_recall": round(s.wall_recall, 3),
                    "rooms": [s.rooms_truth, s.rooms_found],
                }
                for i, s in enumerate(scores)
            ),
            key=lambda d: d["wall_recall"],  # type: ignore[arg-type,return-value]
        )[:5],
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    return 0 if summary.wall_recall >= TARGET_WALL_RECALL else 1


if __name__ == "__main__":
    sys.exit(main())
