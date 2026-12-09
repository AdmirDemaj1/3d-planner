"""Synthetic room photos with exact ground truth, for tests and the evaluation.

A box room (X width, Z length, Y up) is ray-cast from a camera standing near a corner and looking
across the room. Walls have different shades, a skirting board, a door and a window frame; the
floor has a tile grid; the ceiling has a cornice line. Noise and blur imitate a phone photo.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass

import cv2
import numpy as np
from numpy.typing import NDArray

from .raster import Gray, u8

F64 = NDArray[np.float64]


@dataclass
class TrueCamera:
    pos: tuple[float, float, float]  # mm
    yaw: float  # radians, 0 = looking along +Z
    pitch: float  # radians, negative = looking down
    roll: float
    f: float  # px
    width: int
    height: int

    def rotation_wc(self) -> F64:
        """World-from-camera rotation (camera x right, y down, z forward)."""
        cy, sy = math.cos(self.yaw), math.sin(self.yaw)
        cp, sp = math.cos(self.pitch), math.sin(self.pitch)
        cr, sr = math.cos(self.roll), math.sin(self.roll)
        forward = np.array([sy * cp, sp, cy * cp])
        # Right-handed camera (x = y × z): right = forward × up, down = forward × right.
        right0 = np.cross(forward, np.array([0.0, 1.0, 0.0]))
        right0 /= np.linalg.norm(right0)
        down0 = np.cross(forward, right0)
        right = cr * right0 + sr * down0
        down = np.cross(forward, right)
        return np.stack([right, down, forward], axis=1)

    def project(self, p: tuple[float, float, float]) -> tuple[float, float] | None:
        r = self.rotation_wc()
        d = r.T @ (np.asarray(p, dtype=np.float64) - np.asarray(self.pos))
        if d[2] <= 1e-6:
            return None
        u = self.f * d[0] / d[2] + self.width / 2
        v = self.f * d[1] / d[2] + self.height / 2
        if not (0 <= u < self.width and 0 <= v < self.height):
            return None
        return float(u), float(v)


@dataclass
class RoomPhoto:
    image: Gray
    jpeg: bytes
    camera: TrueCamera
    floor_corners: list[tuple[float, float]]  # visible floor corners, in order around the room
    wall: int  # index of the wall the first tapped edge belongs to
    ceiling: tuple[int, tuple[float, float]] | None


def render(room: tuple[float, float, float], cam: TrueCamera, rng: random.Random) -> Gray:
    width_mm, length_mm, height_mm = room
    w, h = cam.width, cam.height
    us, vs = np.meshgrid(np.arange(w) + 0.5, np.arange(h) + 0.5)
    dc = np.stack([(us - w / 2) / cam.f, (vs - h / 2) / cam.f, np.ones_like(us)], axis=-1)
    d = dc @ cam.rotation_wc().T
    o = np.asarray(cam.pos)
    t_best = np.full((h, w), np.inf)
    shade = np.zeros((h, w))
    bounds = [(0, 0.0), (0, width_mm), (1, 0.0), (1, height_mm), (2, 0.0), (2, length_mm)]
    base = [150, 175, 235, 245, 195, 210]  # wall x=0, wall x=W, floor, ceiling, wall z=0, wall z=L
    for k, (axis, value) in enumerate(bounds):
        with np.errstate(divide="ignore", invalid="ignore"):
            t = (value - o[axis]) / d[..., axis]
        t = np.where(t > 0, t, np.inf)
        hit = t < t_best
        t_best = np.where(hit, t, t_best)
        shade = np.where(hit, base[k], shade)
    p = o + d * t_best[..., None]
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    img = shade.copy()
    on_floor = np.isclose(y, 0, atol=1)
    on_ceiling = np.isclose(y, height_mm, atol=1)
    wall = ~(on_floor | on_ceiling)
    # Floor tiles (600 mm grid), skirting, cornice.
    tile = (np.abs(((x + 1e-3) % 600) - 300) > 292) | (np.abs(((z + 1e-3) % 600) - 300) > 292)
    img = np.where(on_floor & tile, img - 70, img)
    img = np.where(wall & (y < 90), 95, img)
    img = np.where(wall & (y > height_mm - 60), img - 40, img)
    # Door on wall z=0 and window on wall x=W (frames only).
    door = wall & np.isclose(z, 0, atol=1) & (np.abs(x - width_mm * 0.3) < 450) & (y < 2100)
    door_frame = door & ((np.abs(np.abs(x - width_mm * 0.3) - 450) < 40) | (np.abs(y - 2100) < 40))
    img = np.where(door, 120, img)
    img = np.where(door_frame, 60, img)
    win = (
        wall
        & np.isclose(x, width_mm, atol=1)
        & (np.abs(z - length_mm * 0.5) < 700)
        & (np.abs(y - 1500) < 600)
    )
    img = np.where(win, 250, img)
    win_frame = win & (
        (np.abs(np.abs(z - length_mm * 0.5) - 700) < 40) | (np.abs(np.abs(y - 1500) - 600) < 40)
    )
    img = np.where(win_frame, 70, img)
    noise = np.random.default_rng(rng.randrange(1 << 30)).normal(0, 6, img.shape)
    out = np.clip(img + noise, 0, 255)
    return u8(cv2.GaussianBlur(out.astype(np.float32), (3, 3), 0.8))


def corner_photos(
    seed: int, size: tuple[int, int] = (1200, 900)
) -> tuple[tuple[float, float, float], list[RoomPhoto]]:
    """A random rectangular room photographed once from near each of its four corners."""
    rng = random.Random(seed)
    room = (rng.uniform(2800, 6000), rng.uniform(3000, 7000), rng.uniform(2500, 3000))
    width_mm, length_mm, height_mm = room
    corners = [(0.0, 0.0), (width_mm, 0.0), (width_mm, length_mm), (0.0, length_mm)]
    photos: list[RoomPhoto] = []
    for i, (cx, cz) in enumerate(corners):
        # Guided capture: stand ~0.5 m from a corner and photograph the far wall between the next
        # two corners, both of its floor corners in view, phone held at chest height.
        inset_x = 500 if cx == 0 else -500
        inset_z = 500 if cz == 0 else -500
        pos = (cx + inset_x, rng.uniform(1400, 1550), cz + inset_z)
        (bx, bz), (ox, oz) = corners[(i + 1) % 4], corners[(i + 2) % 4]
        mx, mz = (bx + ox) / 2, (bz + oz) / 2
        yaw = math.atan2(mx - pos[0], mz - pos[2]) + math.radians(rng.uniform(-6, 6))
        # Phones' main lens is ~70°; the 0.5× wide lens (~100°) is advised for long walls. Like a
        # user following the guide, retake with a wider lens until both wall corners are in view.
        for attempt in range(4):
            hfov = math.radians(min(110.0, rng.uniform(70, 100) + 12 * attempt))
            f = size[0] / 2 / math.tan(hfov / 2)
            pitch = math.radians(rng.uniform(-24, -10))
            cam = TrueCamera(pos, yaw, pitch, math.radians(rng.uniform(-2, 2)), f, *size)
            both = all(
                cam.project((corners[k][0], 0.0, corners[k][1])) is not None
                for k in ((i + 1) % 4, (i + 2) % 4)
            )
            if both:
                break
        image = render(room, cam, rng)
        # Visible floor corners, kept in order around the room and contiguous.
        order = [(i + k) % 4 for k in range(1, 4)]
        visible = [(k, cam.project((corners[k][0], 0.0, corners[k][1]))) for k in order]
        run: list[tuple[int, tuple[float, float]]] = []
        for k, p in visible:
            if p is None:
                if len(run) >= 2:
                    break
                run = []
            else:
                run.append((k, p))
        floor = [p for _, p in run]
        # Corner k is where wall k-1 meets wall k (wall k runs from corner k to corner k+1), and
        # photo i aims at the wall from corner i+1 to corner i+2; edge 0 starts at run[0].
        first_wall = run[0][0] if run else (i + 1) % 4
        ceiling = None
        for idx, (k, _) in enumerate(run):
            top = cam.project((corners[k][0], height_mm, corners[k][1]))
            if top is not None:
                ceiling = (idx, top)
                break
        ok, buf = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 88])
        assert ok
        photos.append(RoomPhoto(image, bytes(buf), cam, floor, first_wall, ceiling))
    return room, photos
