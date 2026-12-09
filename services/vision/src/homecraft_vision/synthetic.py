"""Synthetic floor plans with exact ground truth, for tests and the evaluation set.

A rectangle is split recursively into rooms. Walls are drawn as filled bands (exterior thicker
than interior), with door gaps (leaf + swing arc), window gaps (thin parallel lines), room names,
dimension lines with values, furniture outlines and, optionally, scan noise and a small rotation.
Everything is deterministic for a given seed.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

import cv2
import numpy as np

from .raster import Gray, rotation_matrix, u8

ROOM_NAMES = [
    ("LIVING", "living"),
    ("BEDROOM", "bedroom"),
    ("KITCHEN", "kitchen"),
    ("BATH", "bathroom"),
    ("DINING", "dining"),
    ("OFFICE", "office"),
    ("STORE", "storage"),
    ("HALL", "hallway"),
]


@dataclass
class TruthWall:
    a: tuple[float, float]  # mm
    b: tuple[float, float]
    thickness: float
    exterior: bool


@dataclass
class TruthOpening:
    wall: int
    kind: str  # door | window
    offset: float  # mm from wall.a
    width: float
    swing: str | None = None


@dataclass
class SyntheticPlan:
    image: Gray
    png: bytes
    mm_per_px: float
    # Pixel transform of the drawing: px = mm / mm_per_px + origin, then rotated by `rotation`.
    origin: tuple[float, float]
    rotation: float
    walls: list[TruthWall]
    openings: list[TruthOpening]
    rooms: list[tuple[float, float, float, float]]  # x0, y0, x1, y1 mm
    room_names: list[tuple[str, str]] = field(default_factory=list)
    dimensions: list[tuple[int, tuple[float, float], tuple[float, float]]] = field(
        default_factory=list
    )

    def to_px(self, p: tuple[float, float]) -> tuple[float, float]:
        x = p[0] / self.mm_per_px + self.origin[0]
        y = p[1] / self.mm_per_px + self.origin[1]
        if not self.rotation:
            return x, y
        m, _, _ = rotation_matrix(self._base_shape, self.rotation)
        return float(m[0, 0] * x + m[0, 1] * y + m[0, 2]), float(
            m[1, 0] * x + m[1, 1] * y + m[1, 2]
        )

    _base_shape: tuple[int, int] = (0, 0)


Rect = tuple[float, float, float, float]


def _split(
    rect: Rect,
    rng: random.Random,
    depth: int,
    out: list[Rect],
    cuts: list[tuple[tuple[float, float], tuple[float, float]]],
) -> None:
    x0, y0, x1, y1 = rect
    w, h = x1 - x0, y1 - y0
    can_v, can_h = w >= 5000, h >= 5000
    if depth == 0 or not (can_v or can_h) or (depth < 2 and rng.random() < 0.25):
        out.append(rect)
        return
    vertical = can_v and (not can_h or (w >= h if rng.random() < 0.8 else rng.random() < 0.5))
    if vertical:
        x = round(rng.uniform(x0 + 2400, x1 - 2400) / 100) * 100
        cuts.append(((x, y0), (x, y1)))
        _split((x0, y0, x, y1), rng, depth - 1, out, cuts)
        _split((x, y0, x1, y1), rng, depth - 1, out, cuts)
    else:
        y = round(rng.uniform(y0 + 2400, y1 - 2400) / 100) * 100
        cuts.append(((x0, y), (x1, y)))
        _split((x0, y0, x1, y), rng, depth - 1, out, cuts)
        _split((x0, y, x1, y1), rng, depth - 1, out, cuts)


def generate(seed: int, *, noise: bool = True, rotate: bool = True) -> SyntheticPlan:
    rng = random.Random(seed)
    width = round(rng.uniform(7000, 15000) / 100) * 100
    depth = round(rng.uniform(6000, 11000) / 100) * 100
    rooms: list[tuple[float, float, float, float]] = []
    cuts: list[tuple[tuple[float, float], tuple[float, float]]] = []
    _split((0, 0, width, depth), rng, rng.randint(2, 3), rooms, cuts)

    ext_t = rng.choice([200, 230, 250, 300])
    int_t = rng.choice([100, 120, 150])
    walls = [
        TruthWall((0, 0), (width, 0), ext_t, True),
        TruthWall((width, 0), (width, depth), ext_t, True),
        TruthWall((width, depth), (0, depth), ext_t, True),
        TruthWall((0, depth), (0, 0), ext_t, True),
    ]
    walls += [TruthWall(a, b, int_t, False) for a, b in cuts]

    mm_per_px = rng.uniform(5.0, 9.0)
    margin = 1400  # room for dimension lines
    w_px = math.ceil((width + 2 * margin) / mm_per_px)
    h_px = math.ceil((depth + 2 * margin) / mm_per_px)
    img = np.full((h_px, w_px), 255, dtype=np.uint8)
    origin = (margin / mm_per_px, margin / mm_per_px)

    def px(p: tuple[float, float]) -> tuple[int, int]:
        return round(p[0] / mm_per_px + origin[0]), round(p[1] / mm_per_px + origin[1])

    def line_w(mm: float) -> int:
        return max(1, round(mm / mm_per_px))

    # Openings: a door in every interior wall, one entrance, windows on exterior walls.
    openings: list[TruthOpening] = []
    for i, wall in enumerate(walls):
        length = math.dist(wall.a, wall.b)
        if wall.exterior:
            count = rng.randint(0, 2) if length > 3000 else 0
            for k in range(count):
                wwidth = rng.choice([900, 1200, 1500])
                slot = length / count
                offset = round(slot * k + rng.uniform(500, max(600, slot - wwidth - 500)))
                if offset + wwidth < length - 400:
                    openings.append(TruthOpening(i, "window", offset, wwidth))
        elif length > 1800:
            dwidth = rng.choice([800, 900])
            offset = round(rng.uniform(400, length - dwidth - 400))
            swing = rng.choice(["in-left", "in-right", "out-left", "out-right"])
            openings.append(TruthOpening(i, "door", offset, dwidth, swing))
    # Entrance on the bottom wall, unless a window is there.
    bottom = 2
    if not any(o.wall == bottom for o in openings):
        openings.append(TruthOpening(bottom, "door", 1000, 1000, "in-right"))

    # Walls as filled bands, extended by half the thickness so corners are solid.
    for wall in walls:
        (ax, ay), (bx, by) = wall.a, wall.b
        t = wall.thickness / 2
        x0, x1 = min(ax, bx) - t, max(ax, bx) + t
        y0, y1 = min(ay, by) - t, max(ay, by) + t
        cv2.rectangle(img, px((x0, y0)), px((x1, y1)), 0, -1)

    thin = 1
    for o in openings:
        wall = walls[o.wall]
        (ax, ay), (bx, by) = wall.a, wall.b
        length = math.dist(wall.a, wall.b)
        dx, dy = (bx - ax) / length, (by - ay) / length
        nx, ny = -dy, dx
        p0 = (ax + dx * o.offset, ay + dy * o.offset)
        p1 = (ax + dx * (o.offset + o.width), ay + dy * (o.offset + o.width))
        t = wall.thickness / 2 + 2
        # Clear the gap.
        quad = np.array(
            [
                px((p0[0] + nx * t, p0[1] + ny * t)),
                px((p1[0] + nx * t, p1[1] + ny * t)),
                px((p1[0] - nx * t, p1[1] - ny * t)),
                px((p0[0] - nx * t, p0[1] - ny * t)),
            ],
            dtype=np.int32,
        )
        cv2.fillPoly(img, [quad], 255)
        if o.kind == "window":
            for f in (-0.5, 0.0, 0.5):
                off = f * wall.thickness * 0.9
                cv2.line(
                    img,
                    px((p0[0] + nx * off, p0[1] + ny * off)),
                    px((p1[0] + nx * off, p1[1] + ny * off)),
                    0,
                    thin,
                )
            for p in (p0, p1):
                cv2.line(
                    img,
                    px((p[0] + nx * t, p[1] + ny * t)),
                    px((p[0] - nx * t, p[1] - ny * t)),
                    0,
                    thin,
                )
        else:
            assert o.swing
            hinge = p0 if o.swing.endswith("left") else p1
            other = p1 if hinge is p0 else p0
            side = 1 if o.swing.startswith("in") else -1
            leaf_end = (hinge[0] + nx * side * o.width, hinge[1] + ny * side * o.width)
            cv2.line(img, px(hinge), px(leaf_end), 0, max(thin, line_w(40)))
            a0 = math.degrees(math.atan2(leaf_end[1] - hinge[1], leaf_end[0] - hinge[0]))
            a1 = math.degrees(math.atan2(other[1] - hinge[1], other[0] - hinge[0]))
            if a1 - a0 > 180:
                a1 -= 360
            if a0 - a1 > 180:
                a0 -= 360
            r = round(o.width / mm_per_px)
            cv2.ellipse(img, px(hinge), (r, r), 0, min(a0, a1), max(a0, a1), 0, thin)

    # Room names and a piece of furniture per room.
    names: list[tuple[str, str]] = []
    font_scale = max(0.4, 220 / mm_per_px / 30)
    for x0, y0, x1, y1 in rooms:
        name, kind = rng.choice(ROOM_NAMES)
        names.append((name, kind))
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        (tw, th), _ = cv2.getTextSize(name, cv2.FONT_HERSHEY_SIMPLEX, font_scale, 1)
        c = px((cx, cy))
        cv2.putText(
            img,
            name,
            (c[0] - tw // 2, c[1] + th // 2),
            cv2.FONT_HERSHEY_SIMPLEX,
            font_scale,
            0,
            1,
            cv2.LINE_AA,
        )
        if rng.random() < 0.7:
            fw, fd = rng.uniform(800, 1800), rng.uniform(600, 1600)
            fx, fy = x0 + 500, y1 - 500 - fd
            if fx + fw < x1 - 300 and fy > y0 + 300:
                cv2.rectangle(img, px((fx, fy)), px((fx + fw, fy + fd)), 0, thin)

    # Dimension lines: overall width (top) and depth (left), plus each room's width at the bottom.
    dims: list[tuple[int, tuple[float, float], tuple[float, float]]] = []

    def dim(a: tuple[float, float], b: tuple[float, float], value: int, horizontal: bool) -> None:
        cv2.line(img, px(a), px(b), 0, thin)
        for p in (a, b):
            tick = 150
            cv2.line(img, px((p[0] - tick, p[1] + tick)), px((p[0] + tick, p[1] - tick)), 0, thin)
        text = f"{value / 1000:.2f}"
        mid = px(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, font_scale * 0.8, 1)
        if horizontal:
            org = (mid[0] - tw // 2, mid[1] - 4)
        else:
            org = (mid[0] - tw - 6, mid[1] + th // 2)
        cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, font_scale * 0.8, 0, 1, cv2.LINE_AA)
        dims.append((value, a, b))

    dim((0, -800), (width, -800), round(width), True)
    dim((-800, 0), (-800, depth), round(depth), False)
    for x0, _y0, x1, y1 in rooms:
        if y1 == depth:
            dim((x0, depth + 800), (x1, depth + 800), round(x1 - x0), True)

    rotation = 0.0
    base_shape = img.shape
    if noise:
        rng_np = np.random.default_rng(seed)
        speckle = rng_np.random(img.shape) < 0.002
        img[speckle] = 0
        img = u8(cv2.GaussianBlur(img, (3, 3), 0.6))
    if rotate and rng.random() < 0.4:
        rotation = rng.uniform(-2.0, 2.0)
        m, nw, nh = rotation_matrix(img.shape, rotation)
        img = u8(cv2.warpAffine(img, m, (nw, nh), flags=cv2.INTER_LINEAR, borderValue=255))
    if noise and rng.random() < 0.5:
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 80])
        assert ok
        png = bytes(buf)
    else:
        ok, buf = cv2.imencode(".png", img)
        assert ok
        png = bytes(buf)

    plan = SyntheticPlan(
        image=np.asarray(img, dtype=np.uint8),
        png=png,
        mm_per_px=mm_per_px,
        origin=origin,
        rotation=rotation,
        walls=walls,
        openings=openings,
        rooms=rooms,
        room_names=names,
        dimensions=dims,
    )
    plan._base_shape = (int(base_shape[0]), int(base_shape[1]))
    return plan
