"""Metrics for plan recognition against ground truth.

- Wall recall: share of ground-truth walls whose centreline is at least 85 % covered by a
  recognised wall (within half a wall thickness + 3 px). Door and window gaps count as covered:
  the recognised wall spans them with an opening, as the ground truth does.
- Wall precision: share of recognised wall length that lies on a ground-truth wall.
- Rooms: whether the number of closed rooms matches.
- Openings: share of ground-truth openings found on the right wall, with the right type.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass

import numpy as np

from .models import RecognizedPlan
from .synthetic import SyntheticPlan

Pt = tuple[float, float]


def _dist_point_segment(p: Pt, a: Pt, b: Pt) -> float:
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    denom = dx * dx + dy * dy
    t = 0.0 if denom == 0 else max(0.0, min(1.0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / denom))
    return math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy))


def _coverage(a: Pt, b: Pt, others: Sequence[tuple[Pt, Pt]], tol: float) -> float:
    length = math.dist(a, b)
    n = max(2, int(length / 2))
    hits = 0
    for i in range(n + 1):
        t = i / n
        p = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        if any(_dist_point_segment(p, oa, ob) <= tol for oa, ob in others):
            hits += 1
    return hits / (n + 1)


@dataclass
class PlanScore:
    walls_truth: int
    walls_found: int
    wall_precision: float
    rooms_truth: int
    rooms_found: int
    openings_truth: int
    openings_found: int

    @property
    def wall_recall(self) -> float:
        return self.walls_found / self.walls_truth if self.walls_truth else 1.0

    @property
    def rooms_match(self) -> bool:
        return self.rooms_truth == self.rooms_found


def score(truth: SyntheticPlan, result: RecognizedPlan) -> PlanScore:
    m = np.asarray(result.source_transform, dtype=np.float64)

    def to_result(p: Pt) -> Pt:
        x, y = truth.to_px(p)
        return float(m[0, 0] * x + m[0, 1] * y + m[0, 2]), float(
            m[1, 0] * x + m[1, 1] * y + m[1, 2]
        )

    scale = math.hypot(m[0, 0], m[1, 0])  # uploaded px → processed px
    predicted = [(w.a, w.b) for w in result.walls]
    truth_px = [
        (to_result(w.a), to_result(w.b), w.thickness / truth.mm_per_px * scale) for w in truth.walls
    ]

    found = 0
    for a, b, t in truth_px:
        if predicted and _coverage(a, b, predicted, t / 2 + 3) >= 0.85:
            found += 1
    on_truth = 0.0
    total = 0.0
    tsegs = [(a, b) for a, b, _ in truth_px]
    max_t = max((t for _, _, t in truth_px), default=6.0)
    for a, b in predicted:
        length = math.dist(a, b)
        total += length
        on_truth += length * _coverage(a, b, tsegs, max_t / 2 + 3)
    precision = on_truth / total if total else 0.0

    openings_found = 0
    for o in truth.openings:
        w = truth.walls[o.wall]
        length = math.dist(w.a, w.b)
        mid_mm = o.offset + o.width / 2
        mid = to_result(
            (
                w.a[0] + (w.b[0] - w.a[0]) * mid_mm / length,
                w.a[1] + (w.b[1] - w.a[1]) * mid_mm / length,
            )
        )
        for ro in result.openings:
            rw = next((x for x in result.walls if x.id == ro.wall_id), None)
            if rw is None:
                continue
            rl = math.dist(rw.a, rw.b)
            if rl == 0:
                continue
            rm = ro.offset_px + ro.width_px / 2
            rp = (rw.a[0] + (rw.b[0] - rw.a[0]) * rm / rl, rw.a[1] + (rw.b[1] - rw.a[1]) * rm / rl)
            tol = o.width / truth.mm_per_px * scale * 0.5
            if math.dist(rp, mid) <= tol and ro.type == o.kind:
                openings_found += 1
                break

    return PlanScore(
        walls_truth=len(truth.walls),
        walls_found=found,
        wall_precision=precision,
        rooms_truth=len(truth.rooms),
        rooms_found=len(result.rooms),
        openings_truth=len(truth.openings),
        openings_found=openings_found,
    )


@dataclass
class Summary:
    plans: int
    wall_recall: float
    wall_precision: float
    room_count_accuracy: float
    opening_recall: float

    def as_dict(self) -> dict[str, float | int]:
        return {k: round(v, 4) if isinstance(v, float) else v for k, v in self.__dict__.items()}


def summarize(scores: Sequence[PlanScore]) -> Summary:
    walls_truth = sum(s.walls_truth for s in scores)
    openings_truth = sum(s.openings_truth for s in scores)
    return Summary(
        plans=len(scores),
        wall_recall=sum(s.walls_found for s in scores) / max(walls_truth, 1),
        wall_precision=sum(s.wall_precision for s in scores) / max(len(scores), 1),
        room_count_accuracy=sum(1 for s in scores if s.rooms_match) / max(len(scores), 1),
        opening_recall=sum(s.openings_found for s in scores) / max(openings_truth, 1),
    )


def run(
    seeds: Sequence[int],
    recognize_fn: Callable[[bytes], RecognizedPlan],
    make: Callable[[int], SyntheticPlan],
) -> tuple[Summary, list[PlanScore]]:
    scores = [score(plan, recognize_fn(plan.png)) for plan in (make(s) for s in seeds)]
    return summarize(scores), scores
