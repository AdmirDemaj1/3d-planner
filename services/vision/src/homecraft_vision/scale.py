"""Proposes the plan scale (mm per pixel) from dimension annotations.

Claude's span ends are approximate, so each end is snapped to the nearest wall line across the
dimension's direction (wall centre or either face), within a couple of wall thicknesses. Each
annotation gives one estimate; the median wins and agreement sets the confidence.
"""

from __future__ import annotations

import math
import statistics
from collections.abc import Sequence

from .models import DimensionReading, RecognizedWall, ScaleEstimate


def _wall_lines(
    walls: Sequence[RecognizedWall], horizontal_dimension: bool
) -> list[tuple[float, float, float]]:
    """(coordinate, span start, span end) of walls perpendicular to the dimension, with faces."""
    out: list[tuple[float, float, float]] = []
    for w in walls:
        (ax, ay), (bx, by) = w.a, w.b
        vertical_wall = abs(ax - bx) < 1e-6
        horizontal_wall = abs(ay - by) < 1e-6
        if horizontal_dimension and vertical_wall:
            lo, hi = sorted((ay, by))
            for off in (-w.thickness_px / 2, 0.0, w.thickness_px / 2):
                out.append((ax + off, lo, hi))
        elif not horizontal_dimension and horizontal_wall:
            lo, hi = sorted((ax, bx))
            for off in (-w.thickness_px / 2, 0.0, w.thickness_px / 2):
                out.append((ay + off, lo, hi))
    return out


def _snap(value: float, cross: float, lines: list[tuple[float, float, float]], tol: float) -> float:
    best, best_d = value, tol
    for coord, lo, hi in lines:
        d = abs(coord - value)
        # The wall must exist near the dimension line's crossing position (with slack: dimension
        # lines usually sit outside the walls, joined by extension lines).
        if d < best_d and lo - tol * 8 <= cross <= hi + tol * 8:
            best, best_d = coord, d
    return best


def estimate_scale(
    dimensions: Sequence[tuple[str, int, tuple[float, float], tuple[float, float]]],
    walls: Sequence[RecognizedWall],
    thickness: float,
) -> tuple[ScaleEstimate | None, list[DimensionReading]]:
    readings: list[DimensionReading] = []
    estimates: list[float] = []
    tol = max(thickness * 2.0, 6.0)
    for text, value_mm, a, b in dimensions:
        dx, dy = b[0] - a[0], b[1] - a[1]
        angle = math.degrees(math.atan2(abs(dy), abs(dx)))
        length: float | None
        if angle <= 8:  # horizontal dimension
            lines = _wall_lines(walls, True)
            y = (a[1] + b[1]) / 2
            x0, x1 = _snap(a[0], y, lines, tol), _snap(b[0], y, lines, tol)
            length = abs(x1 - x0)
        elif angle >= 82:  # vertical dimension
            lines = _wall_lines(walls, False)
            x = (a[0] + b[0]) / 2
            y0, y1 = _snap(a[1], x, lines, tol), _snap(b[1], x, lines, tol)
            length = abs(y1 - y0)
        else:
            length = math.hypot(dx, dy)
        mm_per_px = value_mm / length if length and length >= 10 else None
        if mm_per_px:
            estimates.append(mm_per_px)
        readings.append(
            DimensionReading(
                text=text,
                value_mm=value_mm,
                a=(round(a[0], 1), round(a[1], 1)),
                b=(round(b[0], 1), round(b[1], 1)),
                length_px=round(length, 1) if length else None,
                mm_per_px=round(mm_per_px, 4) if mm_per_px else None,
            )
        )
    if not estimates:
        return None, readings
    median = statistics.median(estimates)
    agree = [e for e in estimates if abs(e - median) / median <= 0.03]
    # One reading is a guess; three or more that agree are trustworthy.
    support = min(len(agree), 3) / 3
    confidence = round(0.35 + 0.6 * support * (len(agree) / len(estimates)), 2)
    value = statistics.fmean(agree) if agree else median
    return (
        ScaleEstimate(
            mm_per_px=round(value, 4),
            source="dimension_text",
            confidence=confidence,
            samples=len(agree),
        ),
        readings,
    )
