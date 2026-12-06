import { type Mm, mmToM } from "./units.js";

/** A 2D plan point [x, z] in integer mm (see docs/adr/0005-coordinate-system.md). */
export type PlanPoint = readonly [x: Mm, z: Mm];
/** A 3D world point [x, y, z] in metres, y up. */
export type WorldPoint = readonly [x: number, y: number, z: number];

export function distanceMm(a: PlanPoint, b: PlanPoint): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** Signed area in mm² via the shoelace formula (positive = counter-clockwise in plan axes). */
export function signedPolygonAreaMm2(polygon: readonly PlanPoint[]): number {
  if (polygon.length < 3) return 0;
  let twice = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [x1, z1] = polygon[i]!;
    const [x2, z2] = polygon[(i + 1) % polygon.length]!;
    twice += x1 * z2 - x2 * z1;
  }
  return twice / 2;
}

/** Absolute polygon area in mm². */
export function polygonAreaMm2(polygon: readonly PlanPoint[]): number {
  return Math.abs(signedPolygonAreaMm2(polygon));
}

/** Perimeter in mm (closed polygon). */
export function polygonPerimeterMm(polygon: readonly PlanPoint[]): number {
  if (polygon.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < polygon.length; i++) {
    total += distanceMm(polygon[i]!, polygon[(i + 1) % polygon.length]!);
  }
  return total;
}

/** Converts a plan point (mm) plus an elevation (mm) to a 3D world point in metres. */
export function planToWorld(point: PlanPoint, elevationMm: Mm = 0): WorldPoint {
  return [mmToM(point[0]), mmToM(elevationMm), mmToM(point[1])];
}
