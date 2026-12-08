/** Snapping helpers for the plan editor. All inputs and outputs are in plan mm. */

export type Point = readonly [number, number];

/**
 * Snaps the direction from `from` to `to` to the nearest multiple of `stepDeg` (default 45°: 0, 45,
 * 90…) when within `toleranceDeg`, keeping the length. Returns the (possibly unchanged) end point.
 */
export function snapAngle(
  from: Point,
  to: Point,
  stepDeg = 45,
  toleranceDeg = 7,
): [number, number] {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const length = Math.hypot(dx, dz);
  if (length === 0) return [to[0], to[1]];
  const angle = (Math.atan2(dz, dx) * 180) / Math.PI;
  const snapped = Math.round(angle / stepDeg) * stepDeg;
  if (Math.abs(snapped - angle) > toleranceDeg) return [to[0], to[1]];
  const rad = (snapped * Math.PI) / 180;
  return [from[0] + Math.cos(rad) * length, from[1] + Math.sin(rad) * length];
}

/** Nearest candidate within `radius`, or null. */
export function snapToPoints(
  point: Point,
  candidates: readonly Point[],
  radius: number,
): [number, number] | null {
  let best: Point | null = null;
  let bestDist = radius;
  for (const c of candidates) {
    const d = Math.hypot(c[0] - point[0], c[1] - point[1]);
    if (d <= bestDist) {
      best = c;
      bestDist = d;
    }
  }
  return best ? [best[0], best[1]] : null;
}

export function snapToGrid(point: Point, gridMm: number): [number, number] {
  return [Math.round(point[0] / gridMm) * gridMm, Math.round(point[1] / gridMm) * gridMm];
}

/** Integer-mm point (storage is integer mm). */
export function roundPoint(point: Point): [number, number] {
  return [Math.round(point[0]), Math.round(point[1])];
}

/** Angle of a segment in degrees, 0 = +x, measured towards +z (down the screen in plan view). */
export function segmentAngleDeg(from: Point, to: Point): number {
  const deg = (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
  return deg < 0 ? deg + 360 : deg;
}
