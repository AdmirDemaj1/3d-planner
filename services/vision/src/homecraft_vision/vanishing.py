"""Camera from one room photo: line segments → vanishing points → focal length and orientation.

Rooms are "Manhattan": walls, floor edges, door and window frames run along three perpendicular
directions. The vertical vanishing point is found first (RANSAC over near-vertical segments).
Then focal length f and the yaw of the horizontal axes are searched together: each hypothesis
predicts the two horizontal vanishing points, scored by the length of segments pointing at them.
A weak prior (EXIF 35 mm-equivalent focal length, else a typical phone's) breaks ties when the
geometry cannot fix f (for example a level, straight-on photo).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import cv2
import numpy as np
from numpy.typing import NDArray

from .raster import Gray
from .room_geometry import Camera, camera_from_axes

F64 = NDArray[np.float64]
ANGLE_TOL = math.radians(1.5)


@dataclass
class Segments:
    mid: F64  # (n, 2)
    dir: F64  # (n, 2) unit
    length: F64  # (n,)
    line: F64  # (n, 3) homogeneous, normalised


@dataclass
class CameraEstimate:
    camera: Camera
    confidence: float
    focal_source: str  # "vanishing_points" | "exif" | "default"
    lines: int


class CameraError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def detect_segments(gray: Gray) -> Segments:
    h, w = gray.shape
    lsd = cv2.createLineSegmentDetector()
    found = lsd.detect(gray)[0]
    if found is None:
        raise CameraError("NO_LINES", "No straight edges were found in the photo.")
    seg = np.asarray(found, dtype=np.float64).reshape(-1, 4)
    p1, p2 = seg[:, :2], seg[:, 2:]
    length = np.linalg.norm(p2 - p1, axis=1)
    keep = length >= 0.025 * math.hypot(w, h)
    p1, p2, length = p1[keep], p2[keep], length[keep]
    if len(length) < 8:
        raise CameraError(
            "FEW_LINES", "The photo has too few straight edges (walls, floor, frames)."
        )
    ones = np.ones((len(p1), 1))
    line = np.cross(np.hstack([p1, ones]), np.hstack([p2, ones]))
    line /= np.linalg.norm(line[:, :2], axis=1, keepdims=True)
    return Segments((p1 + p2) / 2, (p2 - p1) / length[:, None], length, line)


def _consistent(seg: Segments, vp: F64) -> NDArray[np.bool_]:
    """Segments whose direction points at the (homogeneous) vanishing point."""
    if abs(vp[2]) > 1e-9:
        to = vp[:2] / vp[2] - seg.mid
    else:
        to = np.broadcast_to(vp[:2], seg.mid.shape)
    n = np.linalg.norm(to, axis=1)
    n[n < 1e-9] = 1e-9
    cos = np.abs(np.sum(seg.dir * (to / n[:, None]), axis=1))
    return np.asarray(cos >= math.cos(ANGLE_TOL))


def _refine(seg: Segments, mask: NDArray[np.bool_]) -> F64:
    """Least-squares vanishing point of the given segments (smallest singular vector)."""
    a = seg.line[mask] * seg.length[mask, None]
    _, _, vt = np.linalg.svd(a)
    vp: F64 = vt[-1]
    return vp


def vertical_candidates(
    seg: Segments, rng: np.random.Generator, size: tuple[int, int]
) -> list[F64]:
    """Vertical vanishing point candidates, best first. Receding floor lines also look steep in a
    downward photo, so a candidate must lie far from the image (or at infinity) and roughly
    straight up or down from its centre; floor and wall lines converge near the horizon instead."""
    w, h = size
    centre = np.array([w / 2, h / 2])

    def plausible(vp: F64) -> bool:
        if abs(vp[2]) < 1e-9 * max(1.0, float(np.abs(vp[:2]).max())):
            d = vp[:2]
            far = True
        else:
            d = vp[:2] / vp[2] - centre
            far = float(np.linalg.norm(d)) > 0.9 * max(w, h)
        n = float(np.linalg.norm(d))
        return far and n > 0 and abs(d[1]) / n > math.cos(math.radians(20))

    steep = np.abs(seg.dir[:, 1]) > math.cos(math.radians(35))
    idx = np.flatnonzero(steep)
    if len(idx) < 2:
        raise CameraError(
            "NO_VERTICALS", "No vertical edges (wall corners, door frames) were found."
        )
    scored: list[tuple[float, F64]] = []
    for _ in range(min(500, len(idx) * len(idx))):
        i, j = rng.choice(idx, 2, replace=False)
        vp = np.cross(seg.line[i], seg.line[j])
        if not np.any(vp) or not plausible(vp):
            continue
        mask = _consistent(seg, vp) & steep
        scored.append((float(seg.length[mask].sum()), vp))
    if not scored:
        raise CameraError(
            "NO_VERTICALS", "No vertical edges (wall corners, door frames) were found."
        )
    scored.sort(key=lambda x: -x[0])
    out: list[F64] = []
    for _, vp in scored:
        mask = _consistent(seg, vp) & steep
        refined = _refine(seg, mask) if mask.sum() >= 2 else vp
        if not plausible(refined):
            refined = vp
        # Keep distinct candidates only.
        if all(
            abs(float(np.dot(refined / np.linalg.norm(refined), o / np.linalg.norm(o)))) < 0.999
            for o in out
        ):
            out.append(refined)
        if len(out) >= 4:
            break
    return out


def _perp_basis(up: F64) -> tuple[F64, F64]:
    a = np.cross(up, np.array([0.0, 0.0, 1.0]))
    if np.linalg.norm(a) < 1e-6:
        a = np.cross(up, np.array([1.0, 0.0, 0.0]))
    a /= np.linalg.norm(a)
    b = np.cross(up, a)
    return a, b / np.linalg.norm(b)


def _vp_residuals(seg: Segments, idx: NDArray[np.intp], vp: F64) -> F64:
    """Sine of the angle between each segment and the direction to the vanishing point,
    weighted by √length."""
    if len(idx) == 0:
        return np.zeros(0)
    mid, d = seg.mid[idx], seg.dir[idx]
    if abs(vp[2]) > 1e-12:
        to = vp[:2] / vp[2] - mid
    else:
        to = np.broadcast_to(vp[:2], mid.shape)
    to = to / np.maximum(np.linalg.norm(to, axis=1, keepdims=True), 1e-9)
    res = d[:, 0] * to[:, 1] - d[:, 1] * to[:, 0]
    out: F64 = res * np.sqrt(seg.length[idx])
    return out


def _rotation(omega: F64) -> F64:
    theta = float(np.linalg.norm(omega))
    if theta < 1e-12:
        return np.eye(3)
    k = omega / theta
    kx = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    r: F64 = np.eye(3) + math.sin(theta) * kx + (1 - math.cos(theta)) * (kx @ kx)
    return r


class _Model:
    """f and camera-from-world rotation (columns: world X, up, Z in camera coordinates)."""

    def __init__(self, f: float, r_cw: F64, cx: float, cy: float) -> None:
        self.f, self.r_cw, self.cx, self.cy = f, r_cw, cx, cy

    def k(self, f: float | None = None) -> F64:
        f = self.f if f is None else f
        return np.array([[f, 0, self.cx], [0, f, self.cy], [0, 0, 1.0]])

    def vps(self, f: float | None = None, r: F64 | None = None) -> list[F64]:
        r = self.r_cw if r is None else r
        k = self.k(f)
        return [k @ r[:, i] for i in range(3)]

    def assign(self, seg: Segments, tol: float = math.radians(2.0)) -> list[NDArray[np.intp]]:
        """Segments explained by each vanishing point (each segment to its best one)."""
        best = np.full(len(seg.length), -1)
        best_cos = np.full(len(seg.length), math.cos(tol))
        for i, vp in enumerate(self.vps()):
            if abs(vp[2]) > 1e-12:
                to = vp[:2] / vp[2] - seg.mid
            else:
                to = np.broadcast_to(vp[:2], seg.mid.shape)
            to = to / np.maximum(np.linalg.norm(to, axis=1, keepdims=True), 1e-9)
            cos = np.abs(np.sum(seg.dir * to, axis=1))
            better = cos > best_cos
            best[better] = i
            best_cos[better] = cos[better]
        return [np.flatnonzero(best == i) for i in range(3)]

    def explained(self, seg: Segments) -> float:
        groups = self.assign(seg, ANGLE_TOL)
        return float(sum(seg.length[g].sum() for g in groups))

    def refine(self, seg: Segments, rounds: int = 4) -> None:
        """Levenberg–Marquardt over (log f, small rotation) on all assigned segments."""
        for _ in range(rounds):
            groups = self.assign(seg)
            if sum(len(g) for g in groups) < 6:
                return

            def residuals(p: F64, groups: list[NDArray[np.intp]] = groups) -> F64:
                f = self.f * math.exp(p[0])
                r = _rotation(p[1:]) @ self.r_cw
                vps = self.vps(f, r)
                return np.concatenate(
                    [_vp_residuals(seg, g, vp) for g, vp in zip(groups, vps, strict=True)]
                )

            p = np.zeros(4)
            lam = 1e-3
            for _ in range(20):
                r0 = residuals(p)
                jac = np.empty((len(r0), 4))
                for j in range(4):
                    dp = np.zeros(4)
                    dp[j] = 1e-6
                    jac[:, j] = (residuals(p + dp) - r0) / 1e-6
                a = jac.T @ jac
                try:
                    step = np.linalg.solve(a + lam * np.diag(np.diag(a) + 1e-12), -jac.T @ r0)
                except np.linalg.LinAlgError:
                    break
                # Trust region: at most ±20 % focal length and ±6° rotation per step.
                step[0] = float(np.clip(step[0], -0.2, 0.2))
                norm = float(np.linalg.norm(step[1:]))
                if norm > 0.1:
                    step[1:] *= 0.1 / norm
                candidate = p + step
                if abs(candidate[0]) > 1.0:  # never move f by more than ×e from the start
                    lam *= 10
                    continue
                if float(np.sum(residuals(candidate) ** 2)) < float(np.sum(r0**2)):
                    p = p + step
                    lam *= 0.3
                    if float(np.linalg.norm(step)) < 1e-7:
                        break
                else:
                    lam *= 10
            self.f *= math.exp(p[0])
            self.r_cw = _rotation(p[1:]) @ self.r_cw
            # Re-orthonormalise.
            u, _, vt = np.linalg.svd(self.r_cw)
            self.r_cw = u @ vt


def estimate_camera(
    gray: Gray, focal_prior_px: float | None = None, seed: int = 0
) -> CameraEstimate:
    h, w = gray.shape
    cx, cy = w / 2, h / 2
    seg = detect_segments(gray)
    rng = np.random.default_rng(seed)
    prior = focal_prior_px or 0.75 * max(w, h)
    total = float(seg.length.sum())
    fs = np.geomspace(0.4 * max(w, h), 2.2 * max(w, h), 48)
    thetas = np.radians(np.arange(0, 90, 1.0))

    best_model: _Model | None = None
    best_score = -1.0
    for v_vert in vertical_candidates(seg, rng, (w, h)):
        vert = _consistent(seg, v_vert)
        rest = ~vert

        def grid_score(
            f: float, theta: float, v_vert: F64 = v_vert, rest: NDArray[np.bool_] = rest
        ) -> tuple[float, F64]:
            k = np.array([[f, 0, cx], [0, f, cy], [0, 0, 1]])
            up = np.linalg.solve(k, v_vert)
            up /= np.linalg.norm(up)
            if up[1] > 0:
                up = -up
            a, b = _perp_basis(up)
            x = math.cos(theta) * a + math.sin(theta) * b
            z = np.cross(x, up)
            s = float(seg.length[(_consistent(seg, k @ x) | _consistent(seg, k @ z)) & rest].sum())
            s += 0.01 * total * math.exp(-0.5 * (math.log(f / prior) / 0.35) ** 2)
            return s, np.stack([x, up, z], axis=1)

        cos_tol = math.cos(ANGLE_TOL)
        weights = seg.length * rest

        def scores_for(
            f: float, v_vert: F64 = v_vert, weights: F64 = weights, cos_tol: float = cos_tol
        ) -> F64:
            """Grid scores for every yaw at once (vectorised version of grid_score)."""
            k = np.array([[f, 0, cx], [0, f, cy], [0, 0, 1]])
            up = np.linalg.solve(k, v_vert)
            up /= np.linalg.norm(up)
            if up[1] > 0:
                up = -up
            a, b = _perp_basis(up)
            xs = np.cos(thetas)[:, None] * a + np.sin(thetas)[:, None] * b  # (T, 3)
            zs = np.cross(xs, up)
            hit = np.zeros((len(thetas), len(seg.length)), dtype=bool)
            for dirs in (xs, zs):
                vps = dirs @ k.T  # (T, 3)
                finite = np.abs(vps[:, 2]) > 1e-12
                pts = np.where(
                    finite[:, None], vps[:, :2] / np.where(finite, vps[:, 2], 1)[:, None], 0
                )
                to = np.where(
                    finite[:, None, None], pts[:, None, :] - seg.mid[None], vps[:, None, :2]
                )  # (T, N, 2)
                to = to / np.maximum(np.linalg.norm(to, axis=2, keepdims=True), 1e-9)
                cos = np.abs(np.sum(to * seg.dir[None], axis=2))
                hit |= cos >= cos_tol
            prior_bonus = 0.01 * total * math.exp(-0.5 * (math.log(f / prior) / 0.35) ** 2)
            out: F64 = hit.astype(np.float64) @ weights + prior_bonus
            return out

        best_coarse = (-1.0, prior, 0.0)
        for f in fs:
            sc = scores_for(float(f))
            j = int(np.argmax(sc))
            if sc[j] > best_coarse[0]:
                best_coarse = (float(sc[j]), float(f), float(thetas[j]))
        _, f0, t0 = best_coarse
        model = _Model(f0, grid_score(f0, t0)[1], cx, cy)
        model.refine(seg)
        score = model.explained(seg) + 0.01 * total * math.exp(
            -0.5 * (math.log(model.f / prior) / 0.35) ** 2
        )
        if score > best_score:
            best_score, best_model = score, model
    assert best_model is not None
    m = best_model
    # Did the lines pin down f, or did the prior decide? Compare with the model forced to the prior.
    probe = _Model(prior, m.r_cw.copy(), cx, cy)
    source = (
        "vanishing_points"
        if m.explained(seg) > probe.explained(seg) * 1.03
        else ("exif" if focal_prior_px else "default")
    )
    x, up = m.r_cw[:, 0], m.r_cw[:, 1]
    camera = camera_from_axes(
        m.f,
        cx,
        cy,
        (float(up[0]), float(up[1]), float(up[2])),
        (float(x[0]), float(x[1]), float(x[2])),
    )
    return CameraEstimate(
        camera, round(min(1.0, m.explained(seg) / total), 2), source, len(seg.length)
    )
