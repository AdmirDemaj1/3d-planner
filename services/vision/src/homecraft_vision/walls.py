"""Wall and opening extraction from a binarised plan (ink = 255).

Classical computer vision (no trained model yet, see ADR 0013):

1. Estimate the wall stroke thickness T from run lengths of long straight strokes.
2. Morphological opening with a ~0.6·T square keeps thick strokes (walls) and drops thin ones
   (text, dimension lines, door arcs, window symbols, furniture).
3. Long horizontal and vertical openings split walls by direction; each connected component
   becomes a centreline segment.
4. Collinear segments separated by a door-sized gap are merged into one wall with an opening;
   the ink inside the gap tells a window (thin parallel lines) from a door (arc beside it).
5. Ends are snapped to perpendicular walls so rooms close.

Leftover thick ink that is neither horizontal nor vertical becomes a low-confidence diagonal wall.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

import cv2
import numpy as np
from numpy.typing import NDArray

from .models import DoorSwing, RecognizedOpening, RecognizedWall
from .raster import Gray, u8

Orient = Literal["h", "v", "d"]


@dataclass
class Gap:
    s0: float
    s1: float


@dataclass
class Segment:
    """A wall centreline. For h: y = c, x from s0 to s1. For v: x = c, y from s0 to s1."""

    orient: Orient
    c: float
    s0: float
    s1: float
    thickness: float
    fill: float = 1.0
    gaps: list[Gap] = field(default_factory=list)
    # Diagonal walls only: explicit end points.
    ends: tuple[tuple[float, float], tuple[float, float]] | None = None

    @property
    def length(self) -> float:
        if self.ends:
            (x0, y0), (x1, y1) = self.ends
            return math.hypot(x1 - x0, y1 - y0)
        return self.s1 - self.s0

    def points(self) -> tuple[tuple[float, float], tuple[float, float]]:
        if self.ends:
            return self.ends
        if self.orient == "h":
            return (self.s0, self.c), (self.s1, self.c)
        return (self.c, self.s0), (self.c, self.s1)


def _runs(lines: Gray) -> NDArray[np.int64]:
    """Lengths of consecutive ink runs along axis 0 for every column."""
    padded = np.pad((lines > 0).astype(np.int8), ((1, 1), (0, 0)))
    diff = np.diff(padded, axis=0)
    starts = np.argwhere(diff == 1)
    ends = np.argwhere(diff == -1)
    # argwhere returns row-major order; sort both by (column, row) so starts and ends pair up.
    s = starts[np.lexsort((starts[:, 0], starts[:, 1]))]
    e = ends[np.lexsort((ends[:, 0], ends[:, 1]))]
    return (e[:, 0] - s[:, 0]).astype(np.int64)


def _stroke_runs(binary: Gray) -> NDArray[np.int64]:
    h, w = binary.shape
    length = max(25, round(min(h, w) * 0.04))
    horiz = u8(
        cv2.morphologyEx(
            binary, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (length, 1))
        )
    )
    vert = u8(
        cv2.morphologyEx(
            binary, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, length))
        )
    )
    runs = np.concatenate([_runs(horiz), _runs(vert.T)])
    out: NDArray[np.int64] = runs[(runs >= 1) & (runs <= max(h, w) // 8)]
    return out


def estimate_thickness(binary: Gray) -> float:
    """Wall thickness in px: the thickest stroke width with real support among long strokes."""
    runs = _stroke_runs(binary)
    runs = runs[runs >= 2]
    if len(runs) == 0:
        return 6.0
    counts = np.bincount(runs)
    best_t, best_support, supports = 0, 0.0, {}
    for t in range(2, len(counts)):
        lo, hi = max(2, math.floor(t * 0.8)), min(len(counts) - 1, math.ceil(t * 1.25))
        # Weight by width (ink area): hair-thin lines (furniture, dimensions) are far more
        # numerous than wall strokes but carry much less ink.
        support = float((counts[lo : hi + 1] * np.arange(lo, hi + 1)).sum())
        supports[t] = support
        best_support = max(best_support, support)
    # Prefer the thickest stroke that still has at least 30 % of the strongest support:
    # walls are drawn thicker than every other line on a plan.
    for t in sorted(supports, reverse=True):
        if supports[t] >= 0.3 * best_support and t >= 3:
            best_t = t
            break
    if best_t == 0:
        best_t = max(supports, key=lambda k: supports[k])
    # Refine: weighted mean of runs in the chosen window.
    lo, hi = math.floor(best_t * 0.8), math.ceil(best_t * 1.25)
    window = np.arange(lo, min(hi, len(counts) - 1) + 1)
    weights = counts[window]
    return float((window * weights).sum()) / max(float(weights.sum()), 1.0)


def estimate_line_width(binary: Gray, thickness: float) -> float:
    """Width of the thin drawing lines (text, dimensions, arcs, furniture): the most common
    stroke width clearly thinner than the walls."""
    runs = _stroke_runs(binary)
    thin = runs[runs <= max(2, thickness * 0.3)]
    if len(thin) == 0:
        return 1.0
    return float(np.bincount(thin).argmax())


def wall_mask(binary: Gray, thickness: float, line_width: float) -> Gray:
    # Wide enough to erase thin lines (about twice their width), narrow enough to keep interior
    # walls, which can be a third of the exterior wall thickness.
    k = int(min(max(3, round(line_width * 2 + 1)), max(3, round(thickness * 0.3))))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
    opened = cv2.morphologyEx(binary, cv2.MORPH_OPEN, kernel)
    # Close pinholes and anti-aliasing seams inside walls.
    closed = cv2.morphologyEx(opened, cv2.MORPH_CLOSE, kernel)
    return np.asarray(closed, dtype=np.uint8)


def _components(mask: Gray, orient: Literal["h", "v"], thickness: float) -> list[Segment]:
    n, _labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    out: list[Segment] = []
    for i in range(1, n):
        x, y, w, h, area = (int(v) for v in stats[i])
        long_side, short_side = (w, h) if orient == "h" else (h, w)
        if long_side < 1.2 * thickness:
            continue
        # Mean thickness (area / length) is robust to slight tilt; cap thick blobs (columns,
        # hatched areas) but keep their axis.
        t = min(area / max(long_side, 1), float(short_side), thickness * 1.6)
        fill = area / max(w * h, 1)
        if orient == "h":
            out.append(Segment("h", y + h / 2, float(x), float(x + w), t, fill))
        else:
            out.append(Segment("v", x + w / 2, float(y), float(y + h), t, fill))
    return out


# Wide openings (sliding doors, window walls) are bridged up to this many wall thicknesses when
# the gap itself shows a drawn door or window symbol; empty gaps only up to `max_gap`.
SYMBOL_GAP = 20


def _merge_collinear(
    segs: list[Segment],
    thickness: float,
    max_gap: float,
    has_symbol: Callable[[Segment, float, float], bool] | None = None,
) -> list[Segment]:
    """Joins pieces of the same wall line; door- and window-sized gaps are kept as `gaps`."""
    segs = sorted(segs, key=lambda s: (s.c, s.s0))
    # Cluster by centre line.
    lines: list[list[Segment]] = []
    for s in segs:
        if lines and abs(lines[-1][-1].c - s.c) <= thickness * 0.5:
            lines[-1].append(s)
        else:
            lines.append([s])
    merged: list[Segment] = []
    for line in lines:
        line.sort(key=lambda s: s.s0)
        cur = Segment(
            line[0].orient, line[0].c, line[0].s0, line[0].s1, line[0].thickness, line[0].fill
        )
        weight = cur.length
        for s in line[1:]:
            gap = s.s0 - cur.s1
            bridge = gap <= max_gap or (
                has_symbol is not None
                and gap <= thickness * SYMBOL_GAP
                and has_symbol(cur, cur.s1, s.s0)
            )
            if bridge:
                if gap > thickness * 0.5:
                    cur.gaps.append(Gap(cur.s1, s.s0))
                total = weight + s.length
                cur.c = (cur.c * weight + s.c * s.length) / total
                cur.thickness = (cur.thickness * weight + s.thickness * s.length) / total
                cur.fill = min(cur.fill, s.fill)
                cur.s1 = max(cur.s1, s.s1)
                weight = total
            else:
                merged.append(cur)
                cur = Segment(s.orient, s.c, s.s0, s.s1, s.thickness, s.fill)
                weight = cur.length
        merged.append(cur)
    return merged


def _snap_junctions(segs: list[Segment], tol: float) -> None:
    """Moves wall ends onto perpendicular walls they nearly touch (L, T and + junctions)."""
    hs = [s for s in segs if s.orient == "h"]
    vs = [s for s in segs if s.orient == "v"]
    for h in hs:
        for v in vs:
            if not (v.s0 - tol <= h.c <= v.s1 + tol and h.s0 - tol <= v.c <= h.s1 + tol):
                continue
            if abs(h.s0 - v.c) <= tol:
                h.s0 = v.c
            if abs(h.s1 - v.c) <= tol:
                h.s1 = v.c
            if abs(v.s0 - h.c) <= tol:
                v.s0 = h.c
            if abs(v.s1 - h.c) <= tol:
                v.s1 = h.c


def _close_dangling(segs: list[Segment], thickness: float, max_gap: float) -> None:
    """A wall end that stops short of a perpendicular wall (a door right next to a corner, whose
    stub is too short to detect) is extended to that wall, and the gap becomes an opening."""
    tol = thickness * 1.3
    for s in segs:
        if s.orient == "d":
            continue
        cross = [p for p in segs if p.orient not in ("d", s.orient)]
        for end in ("s0", "s1"):
            value = getattr(s, end)
            if any(abs(value - p.c) <= tol and p.s0 - tol <= s.c <= p.s1 + tol for p in cross):
                continue  # already joined
            direction = -1 if end == "s0" else 1
            best: Segment | None = None
            for p in cross:
                dist = (p.c - value) * direction
                if thickness * 0.5 < dist <= max_gap and p.s0 - tol <= s.c <= p.s1 + tol:
                    if best is None or dist < (best.c - value) * direction:
                        best = p
            if best is None:
                continue
            face = best.c - direction * best.thickness / 2
            lo, hi = sorted((value, face))
            if hi - lo > thickness * 0.5:
                s.gaps.append(Gap(lo, hi))
                s.gaps.sort(key=lambda g: g.s0)
            setattr(s, end, best.c)


def _snap_parallel_ends(segs: list[Segment], tol: float) -> None:
    """Aligns centre lines that are almost the same (scan noise) so corners meet exactly."""
    for orient in ("h", "v"):
        group = sorted((s for s in segs if s.orient == orient), key=lambda s: s.c)
        for a, b in itertools.pairwise(group):
            if abs(a.c - b.c) <= tol * 0.25:
                b.c = a.c


def _drop_door_leaves(segs: list[Segment]) -> list[Segment]:
    """A door leaf drawn open is a stroke perpendicular to a wall, hinged at one end of a gap,
    about as long as the gap is wide, and thinner than the wall. It is not a wall."""
    hinges: list[tuple[float, float, float, float, Orient]] = []  # x, y, gap width, wall t, orient
    for w in segs:
        for g in w.gaps:
            for end in (g.s0, g.s1):
                x, y = (end, w.c) if w.orient == "h" else (w.c, end)
                hinges.append((x, y, g.s1 - g.s0, w.thickness, w.orient))
    keep: list[Segment] = []
    for s in segs:
        if s.orient == "d" or s.gaps:
            keep.append(s)
            continue
        leaf = False
        for x, y, width, wall_t, orient in hinges:
            if orient == s.orient or s.thickness >= wall_t * 0.8:
                continue
            if abs(s.length - width) > 0.35 * width:
                continue
            for px, py in s.points():
                if math.hypot(px - x, py - y) <= wall_t * 1.5:
                    leaf = True
        if not leaf:
            keep.append(s)
    return keep


def _diagonals(mask: Gray, hv: Gray, thickness: float) -> list[Segment]:
    """Thick ink left over after removing horizontal and vertical walls."""
    grow = cv2.dilate(
        hv,
        cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3)),
        iterations=max(1, round(thickness / 2)),
    )
    rest = cv2.bitwise_and(mask, cv2.bitwise_not(grow))
    contours, _ = cv2.findContours(rest, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    out: list[Segment] = []
    for c in contours:
        (cx, cy), (w, h), angle = cv2.minAreaRect(c)
        long_side, short_side = max(w, h), min(w, h)
        if (
            long_side < 4 * thickness
            or short_side > 2.5 * thickness
            or short_side < 0.4 * thickness
        ):
            continue
        theta = math.radians(angle if w >= h else angle + 90)
        dx, dy = math.cos(theta) * long_side / 2, math.sin(theta) * long_side / 2
        ends = ((cx - dx, cy - dy), (cx + dx, cy + dy))
        out.append(Segment("d", 0, 0, long_side, short_side, 0.6, ends=ends))
    return out


def extract_segments(binary: Gray) -> tuple[list[Segment], float]:
    thickness = estimate_thickness(binary)
    line_width = estimate_line_width(binary, thickness)
    mask = wall_mask(binary, thickness, line_width)
    # Short enough to keep the wall stub between a door and a corner.
    run = max(3, round(thickness * 1.5))
    horiz = u8(
        cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (run, 1)))
    )
    vert = u8(
        cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, run)))
    )
    max_gap = thickness * 9

    def has_symbol(seg: Segment, s0: float, s1: float) -> bool:
        """Thin lines (or short wall pieces) run along the wall line across most of the gap:
        a drawn sliding door or window, so the wall continues there."""
        view = binary if seg.orient == "h" else binary.T
        half = max(1, round(seg.thickness / 2))
        c = round(seg.c)
        band = view[max(0, c - half) : c + half + 1, max(0, round(s0)) : round(s1)]
        return band.size > 0 and float((band.max(axis=0) > 0).mean()) >= 0.6

    segs = _merge_collinear(_components(horiz, "h", thickness), thickness, max_gap, has_symbol)
    segs += _merge_collinear(_components(vert, "v", thickness), thickness, max_gap, has_symbol)
    # Drop stubs (thick text, arrowheads) and strokes far thinner than any wall (door leaves
    # drawn with a heavier pen). Interior walls can be a third of the exterior thickness.
    min_t = max(thickness * 0.22, line_width * 2.5)
    segs = [s for s in segs if s.length >= 2.5 * thickness and s.thickness >= min_t]
    segs = _drop_door_leaves(segs)
    _snap_parallel_ends(segs, thickness)
    _snap_junctions(segs, thickness * 1.3)
    _close_dangling(segs, thickness, thickness * 7)
    segs += _diagonals(mask, u8(cv2.bitwise_or(horiz, vert)), thickness)
    return segs, thickness


def _classify_gap(
    binary: Gray, seg: Segment, gap: Gap, thickness: float
) -> tuple[str, DoorSwing | None, float]:
    """Window if thin lines run through the wall band across the gap; otherwise a door, with the
    swing side and hinge end read from where the arc and leaf are drawn."""
    h_img, w_img = binary.shape
    t2 = max(1, round(seg.thickness / 2))
    width = gap.s1 - gap.s0
    s0, s1 = round(gap.s0), round(gap.s1)
    c = round(seg.c)
    view = binary if seg.orient == "h" else binary.T
    span_max = w_img if seg.orient == "h" else h_img
    cross_max = h_img if seg.orient == "h" else w_img
    s0, s1 = max(0, s0), min(span_max, s1)
    if s1 - s0 < 2:
        return "door", "in-left", 0.3
    band = view[max(0, c - t2) : min(cross_max, c + t2 + 1), s0:s1]
    covered = float((band.max(axis=0) > 0).mean()) if band.size else 0.0
    if covered >= 0.8:
        return "window", None, 0.75
    reach = round(width)
    inner = s0 + max(1, round(width * 0.1)), s1 - max(1, round(width * 0.1))
    after = view[min(cross_max, c + t2 + 1) : min(cross_max, c + reach), inner[0] : inner[1]]
    before = view[max(0, c - reach) : max(0, c - t2), inner[0] : inner[1]]
    ink_after = float((after > 0).mean()) if after.size else 0.0
    ink_before = float((before > 0).mean()) if before.size else 0.0
    if max(ink_after, ink_before) < 0.004:
        # Plain gap: an open passage.
        return "door", "none", 0.45
    # In image coordinates the wall runs a→b towards +s; its normal (−dy, dx) points to +cross
    # for horizontal walls (a→b = +x gives (0, 1)) and to −cross for vertical walls (a→b = +y
    # gives (−1, 0)). "in" swings towards that normal (packages/geometry doorSwingArc).
    towards_plus = ink_after >= ink_before
    normal_plus = seg.orient == "h"
    inward = towards_plus == normal_plus
    # Hinge: the open leaf is a straight stroke running the full swing depth at the hinge jamb;
    # the arc only runs close to the other jamb near the wall. Count rows with ink at each jamb.
    e = max(3, round(width * 0.12))
    if towards_plus:
        rows = slice(min(cross_max, c + t2 + 1), min(cross_max, c + reach))
    else:
        rows = slice(max(0, c - reach), max(0, c - t2))

    def jamb(at: int) -> float:
        strip = view[rows, max(0, at - e) : min(span_max, at + e + 1)]
        return float((strip.max(axis=1) > 0).mean()) if strip.size else 0.0

    hinge_left = jamb(s0) >= jamb(s1)  # "left" = hinge at the a end
    swing: DoorSwing = ("in-" if inward else "out-") + ("left" if hinge_left else "right")  # type: ignore[assignment]
    clarity = abs(ink_after - ink_before) / max(ink_after, ink_before)
    return "door", swing, round(0.5 + 0.3 * clarity, 2)


def to_walls(
    binary: Gray, segs: list[Segment], thickness: float
) -> tuple[list[RecognizedWall], list[RecognizedOpening]]:
    walls: list[RecognizedWall] = []
    openings: list[RecognizedOpening] = []
    for i, s in enumerate(sorted(segs, key=lambda s: (s.orient, s.c, s.s0))):
        wid = f"w{i + 1}"
        a, b = s.points()
        conf = 0.45 if s.orient == "d" else min(0.95, 0.55 + 0.4 * s.fill)
        walls.append(
            RecognizedWall(
                id=wid,
                a=(round(a[0], 1), round(a[1], 1)),
                b=(round(b[0], 1), round(b[1], 1)),
                thickness_px=round(s.thickness, 1),
                confidence=round(conf, 2),
            )
        )
        for g in s.gaps:
            kind, swing, gconf = _classify_gap(binary, s, g, thickness)
            openings.append(
                RecognizedOpening(
                    id=f"o{len(openings) + 1}",
                    wall_id=wid,
                    type="window" if kind == "window" else "door",
                    offset_px=round(g.s0 - s.s0, 1),
                    width_px=round(g.s1 - g.s0, 1),
                    swing=swing,
                    confidence=gconf,
                )
            )
    return walls, openings
