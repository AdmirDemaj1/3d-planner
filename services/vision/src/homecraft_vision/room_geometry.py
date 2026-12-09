"""Room from photos: camera model and reconstruction (mirrored in packages/geometry/photo-room.ts,
checked against the same fixture).

Conventions
- Image pixels: u right, v down. Intrinsics: focal length f (px), principal point (cx, cy).
- Camera frame: x right, y down, z forward.
- World frame: Y up, X and Z horizontal along the room's walls (Manhattan axes). The camera sits
  at (0, 1, 0): lengths from one photo are in units of that photo's camera height.
- `r_wc` is the 3×3 world-from-camera rotation (row-major), so d_world = r_wc · d_camera.

Reconstruction (rectangular rooms)
1. Each tapped floor corner is cast onto the floor plane (y = 0).
2. A ceiling corner tapped above a floor corner gives the ceiling height in that photo's units,
   which puts every photo in one common unit (ceiling height = 1).
3. Photos are taken turning clockwise, one per wall, so photo k shows wall k: walls 0 and 2 give the
   width, walls 1 and 3 the depth. One real measurement (a wall or the ceiling) sets the scale.
"""

from __future__ import annotations

import itertools
import math
import statistics
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

Vec3 = tuple[float, float, float]
Mat3 = tuple[Vec3, Vec3, Vec3]
MeasurementKind = Literal["wall_length", "ceiling_height"]


@dataclass
class Camera:
    f: float
    cx: float
    cy: float
    r_wc: Mat3


@dataclass
class PhotoClicks:
    camera: Camera
    # Floor corners tapped left to right: the shown wall's two ends, optionally continuing onto
    # the next wall to the right.
    floor: list[tuple[float, float]]
    # Which wall the photo shows: photos are taken turning clockwise, one per wall (0–3).
    wall: int = 0
    # Index into `floor` of the corner below the tapped ceiling point, and the ceiling pixel.
    ceiling: tuple[int, tuple[float, float]] | None = None
    # How well the photo's lines fit the estimated camera (0–1, from vanishing points).
    confidence: float = 1.0


# Photos whose camera fit is this much worse than the best photo of the same wall direction are
# not used when a better one exists.
CONFIDENCE_MARGIN = 0.12
LOW_CONFIDENCE = 0.85


@dataclass
class RoomEstimate:
    """Walls 0 and 2 have length `width_mm`, walls 1 and 3 `depth_mm`."""

    width_mm: int
    depth_mm: int
    ceiling_mm: int | None
    confidence: float
    warnings: list[str] = field(default_factory=list)


class ReconstructionError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def ray(cam: Camera, u: float, v: float) -> Vec3:
    dc = ((u - cam.cx) / cam.f, (v - cam.cy) / cam.f, 1.0)
    r = cam.r_wc
    return (
        r[0][0] * dc[0] + r[0][1] * dc[1] + r[0][2] * dc[2],
        r[1][0] * dc[0] + r[1][1] * dc[1] + r[1][2] * dc[2],
        r[2][0] * dc[0] + r[2][1] * dc[1] + r[2][2] * dc[2],
    )


def floor_point(cam: Camera, u: float, v: float) -> tuple[float, float] | None:
    """Where the pixel's ray meets the floor (camera height = 1); None above the horizon."""
    dx, dy, dz = ray(cam, u, v)
    if dy >= -1e-6:
        return None
    t = 1.0 / -dy
    return (t * dx, t * dz)


def ceiling_height(cam: Camera, corner: tuple[float, float], u: float, v: float) -> float | None:
    """Height of the point on the vertical through the floor `corner` seen at pixel (u, v)."""
    dx, dy, dz = ray(cam, u, v)
    hh = dx * dx + dz * dz
    if hh < 1e-12:
        return None
    t = (corner[0] * dx + corner[1] * dz) / hh
    if t <= 0:
        return None
    h = 1.0 + t * dy
    return h if h > 1.0 else None


def reconstruct(
    photos: Sequence[PhotoClicks], kind: MeasurementKind, measurement_mm: float, wall: int = 0
) -> RoomEstimate:
    """`kind` "wall_length" uses the real length of wall `wall`; "ceiling_height" the height."""
    warnings: list[str] = []
    measured: list[tuple[int, float, PhotoClicks]] = []  # wall, length (photo units), photo
    heights: dict[int, float] = {}
    for n, p in enumerate(photos):
        pts = [floor_point(p.camera, u, v) for u, v in p.floor]
        if any(q is None for q in pts):
            raise ReconstructionError(
                "CORNER_ABOVE_HORIZON", "A floor corner is above the horizon."
            )
        pts_ok = [q for q in pts if q is not None]
        for j, ((x0, z0), (x1, z1)) in enumerate(itertools.pairwise(pts_ok)):
            # Measured along the wall's own axis (walls are perpendicular to each other).
            measured.append(((p.wall + j) % 4, max(abs(x1 - x0), abs(z1 - z0)), p))
        if p.ceiling is not None:
            idx, (u, v) = p.ceiling
            if 0 <= idx < len(pts_ok):
                h = ceiling_height(p.camera, pts_ok[idx], u, v)
                if h:
                    heights[n] = h

    if kind == "ceiling_height" and not heights:
        raise ReconstructionError(
            "CEILING_NOT_MARKED", "Tap a ceiling corner to use the ceiling height."
        )
    if not heights:
        warnings.append("assumed_equal_camera_height")
    # Common unit = ceiling height. A photo's camera height in that unit is 1/h; photos without a
    # ceiling tap use the median of the others (people hold the phone at about the same height).
    default_cam = statistics.median(1.0 / h for h in heights.values()) if heights else 1.0
    index = {id(p): n for n, p in enumerate(photos)}
    by_parity: dict[int, list[float]] = {0: [], 1: []}
    for parity in (0, 1):
        group = [(length, p) for w, length, p in measured if w % 2 == parity]
        if not group:
            continue
        best = max(p.confidence for _, p in group)
        for length, p in group:
            if p.confidence < best - CONFIDENCE_MARGIN:
                if "photo_ignored" not in warnings:
                    warnings.append("photo_ignored")
                continue
            n = index[id(p)]
            cam_h = 1.0 / heights[n] if n in heights else default_cam
            by_parity[parity].append(length * cam_h)
    if any(p.confidence < LOW_CONFIDENCE for p in photos):
        warnings.append("low_confidence_photo")
    if not by_parity[0] or not by_parity[1]:
        raise ReconstructionError(
            "WALLS_MISSING", "Mark the floor corners of at least one long and one short wall."
        )
    width_u, depth_u = statistics.median(by_parity[0]), statistics.median(by_parity[1])
    if kind == "wall_length":
        scale = measurement_mm / (width_u if wall % 2 == 0 else depth_u)
    else:
        scale = measurement_mm  # the ceiling height is 1 in common units
    spread = [
        abs(x - statistics.median(g)) / statistics.median(g) for g in by_parity.values() for x in g
    ]
    confidence = max(0.0, min(1.0, 1.0 - 5 * max(spread)))
    if max(spread) > 0.05:
        warnings.append("walls_disagree")
    ceiling_mm = round(scale) if heights else None
    return RoomEstimate(
        round(width_u * scale), round(depth_u * scale), ceiling_mm, round(confidence, 2), warnings
    )


def camera_from_axes(f: float, cx: float, cy: float, up_c: Vec3, x_c: Vec3) -> Camera:
    """World-from-camera rotation from the world up and X directions seen in the camera frame."""

    def norm(v: Vec3) -> Vec3:
        n = math.sqrt(sum(c * c for c in v)) or 1.0
        return (v[0] / n, v[1] / n, v[2] / n)

    def cross(a: Vec3, b: Vec3) -> Vec3:
        return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])

    up = norm(up_c)
    if up[1] > 0:  # world up must point up in the image (camera y is down)
        up = (-up[0], -up[1], -up[2])
    # Make X exactly perpendicular to up, then Z = X × Y.
    dot = sum(x * u for x, u in zip(x_c, up, strict=True))
    x = norm((x_c[0] - dot * up[0], x_c[1] - dot * up[1], x_c[2] - dot * up[2]))
    z = cross(x, up)
    # Columns of camera-from-world are the world axes in camera coords; world-from-camera is its
    # transpose, i.e. rows are those axes.
    return Camera(f, cx, cy, (x, up, z))
