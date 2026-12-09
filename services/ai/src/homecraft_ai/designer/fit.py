"""Fit checks: Python mirror of packages/geometry/src/fit.ts (and the wall helpers it uses).

The same fixture (packages/geometry/fixtures/fit.json, written by the TypeScript tests) is checked
by both implementations, so the layout solver and the planner agree on what "fits".
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

Vec2 = tuple[float, float]
Placement = Literal["floor", "wall", "ceiling", "on_surface", "outdoor"]

DEFAULT_WALKWAY_MM = 800
RUG_MAX_HEIGHT_MM = 30
TOUCH_TOLERANCE_MM = 2


@dataclass
class Wall:
    id: str
    a: Vec2
    b: Vec2
    thickness: float


@dataclass
class Opening:
    id: str
    wall_id: str
    type: Literal["door", "window"]
    offset: float
    width: float
    height: float
    sill_height: float | None = None
    swing: str | None = None


@dataclass
class Item:
    id: str
    pos: tuple[float, float, float]
    rot_y: float
    width: float
    depth: float
    height: float
    placement: Placement = "floor"
    wall_id: str | None = None


@dataclass
class Floor:
    ceiling_height: float
    walls: list[Wall]
    openings: list[Opening]
    rooms: list[list[Vec2]] = field(default_factory=list)


@dataclass(frozen=True)
class Warning:
    item_id: str
    code: str
    other_id: str | None = None


def wall_length(w: Wall) -> float:
    return math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])


def wall_direction(w: Wall) -> Vec2:
    n = wall_length(w) or 1.0
    return ((w.b[0] - w.a[0]) / n, (w.b[1] - w.a[1]) / n)


def point_along_wall(w: Wall, offset: float) -> Vec2:
    dx, dz = wall_direction(w)
    return (w.a[0] + dx * offset, w.a[1] + dz * offset)


def wall_outline(w: Wall) -> list[Vec2]:
    dx, dz = wall_direction(w)
    h = w.thickness / 2
    nx, nz = -dz * h, dx * h
    return [
        (w.a[0] + nx, w.a[1] + nz),
        (w.b[0] + nx, w.b[1] + nz),
        (w.b[0] - nx, w.b[1] - nz),
        (w.a[0] - nx, w.a[1] - nz),
    ]


def item_footprint(pos: Sequence[float], rot_y: float, width: float, depth: float) -> list[Vec2]:
    r = math.radians(rot_y)
    cos, sin = math.cos(r), math.sin(r)
    hw, hd = width / 2, depth / 2
    return [
        (pos[0] + x * cos + z * sin, pos[2] - x * sin + z * cos)
        for x, z in ((-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd))
    ]


def _axes(poly: Sequence[Vec2]) -> list[Vec2]:
    out: list[Vec2] = []
    for i, p in enumerate(poly):
        q = poly[(i + 1) % len(poly)]
        ex, ez = q[0] - p[0], q[1] - p[1]
        n = math.hypot(ex, ez) or 1.0
        out.append((-ez / n, ex / n))
    return out


def convex_overlap(a: Sequence[Vec2], b: Sequence[Vec2]) -> float:
    best = math.inf
    for ax in (*_axes(a), *_axes(b)):

        def project(poly: Sequence[Vec2], ax: Vec2 = ax) -> tuple[float, float]:
            ds = [p[0] * ax[0] + p[1] * ax[1] for p in poly]
            return min(ds), max(ds)

        a0, a1 = project(a)
        b0, b1 = project(b)
        overlap = min(a1, b1) - max(a0, b0)
        if overlap <= 0:
            return 0.0
        best = min(best, overlap)
    return best


def door_swing_polygon(w: Wall, door: Opening) -> list[Vec2] | None:
    swing = door.swing or "in-left"
    if swing in ("sliding", "none"):
        return None
    dx, dz = wall_direction(w)
    hinge_at_start = swing.endswith("left")
    hinge = point_along_wall(w, door.offset if hinge_at_start else door.offset + door.width)
    along = math.atan2(dz, dx) + (0 if hinge_at_start else math.pi)
    side = 1 if swing.startswith("in") else -1
    opened = along + side * (math.pi / 2) * (1 if hinge_at_start else -1)
    start, end = min(along, opened), max(along, opened)
    pts: list[Vec2] = [hinge]
    for i in range(9):
        t = start + (end - start) * i / 8
        pts.append((hinge[0] + math.cos(t) * door.width, hinge[1] + math.sin(t) * door.width))
    return pts


def door_walkway(w: Wall, door: Opening, clearance: float = DEFAULT_WALKWAY_MM) -> list[Vec2]:
    dx, dz = wall_direction(w)
    nx, nz = -dz, dx
    a = point_along_wall(w, door.offset)
    b = point_along_wall(w, door.offset + door.width)
    return [
        (a[0] + nx * clearance, a[1] + nz * clearance),
        (b[0] + nx * clearance, b[1] + nz * clearance),
        (b[0] - nx * clearance, b[1] - nz * clearance),
        (a[0] - nx * clearance, a[1] - nz * clearance),
    ]


def point_in_polygon(p: Vec2, polygon: Sequence[Vec2]) -> bool:
    """Ray casting, matching packages/geometry pointInPolygon."""
    inside = False
    n = len(polygon)
    j = n - 1
    for i in range(n):
        xi, zi = polygon[i]
        xj, zj = polygon[j]
        if (zi > p[1]) != (zj > p[1]) and p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi:
            inside = not inside
        j = i
    return inside


def _is_rug(i: Item) -> bool:
    return i.placement == "floor" and i.height <= RUG_MAX_HEIGHT_MM


def _on_floor(i: Item) -> bool:
    return i.placement in ("floor", "outdoor") and not _is_rug(i)


def _vertical_overlap(a: Item, b: Item) -> bool:
    return (
        a.pos[1] < b.pos[1] + b.height - TOUCH_TOLERANCE_MM
        and b.pos[1] < a.pos[1] + a.height - TOUCH_TOLERANCE_MM
    )


def check_fit(
    floor: Floor, items: Sequence[Item], clearance: float = DEFAULT_WALKWAY_MM
) -> list[Warning]:
    warnings: list[Warning] = []
    fps = {i.id: item_footprint(i.pos, i.rot_y, i.width, i.depth) for i in items}
    walls = {w.id: w for w in floor.walls}
    outlines = {w.id: wall_outline(w) for w in floor.walls}
    for item in items:
        fp = fps[item.id]
        if item.pos[1] + item.height > floor.ceiling_height + TOUCH_TOLERANCE_MM:
            warnings.append(Warning(item.id, "too_tall"))
        if item.placement != "ceiling":
            for w in floor.walls:
                if item.wall_id == w.id:
                    continue
                if convex_overlap(fp, outlines[w.id]) > TOUCH_TOLERANCE_MM:
                    warnings.append(Warning(item.id, "wall_collision", w.id))
                    break
        if _on_floor(item):
            for door in floor.openings:
                if door.type != "door" or door.wall_id not in walls:
                    continue
                w = walls[door.wall_id]
                swing = door_swing_polygon(w, door)
                if swing and convex_overlap(fp, swing) > TOUCH_TOLERANCE_MM:
                    warnings.append(Warning(item.id, "blocks_door", door.id))
                elif convex_overlap(fp, door_walkway(w, door, clearance)) > TOUCH_TOLERANCE_MM:
                    warnings.append(Warning(item.id, "blocks_walkway", door.id))
        if item.placement == "wall" and item.wall_id and item.wall_id in walls:
            w = walls[item.wall_id]
            dx, dz = wall_direction(w)
            ts = [(p[0] - w.a[0]) * dx + (p[1] - w.a[1]) * dz for p in fp]
            lo, hi = min(ts), max(ts)
            for win in floor.openings:
                if win.type != "window" or win.wall_id != w.id:
                    continue
                sill = win.sill_height or 0
                if (
                    lo < win.offset + win.width
                    and win.offset < hi
                    and item.pos[1] < sill + win.height
                    and sill < item.pos[1] + item.height
                ):
                    warnings.append(Warning(item.id, "covers_window", win.id))
        if floor.rooms and item.placement != "outdoor":
            if not any(point_in_polygon((item.pos[0], item.pos[2]), r) for r in floor.rooms):
                warnings.append(Warning(item.id, "outside_room"))
    for i, a in enumerate(items):
        for b in items[i + 1 :]:
            if _is_rug(a) or _is_rug(b) or not _vertical_overlap(a, b):
                continue
            if convex_overlap(fps[a.id], fps[b.id]) > TOUCH_TOLERANCE_MM:
                warnings.append(Warning(a.id, "item_collision", b.id))
                warnings.append(Warning(b.id, "item_collision", a.id))
    return warnings
