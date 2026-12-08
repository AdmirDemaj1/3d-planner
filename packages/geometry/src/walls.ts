import { type PlanPoint, distanceMm } from "./polygon.js";
import type { Mm } from "./units.js";

/** Minimal wall shape (matches the scene schema: centreline a → b, thickness in mm). */
export interface WallLike {
  a: PlanPoint;
  b: PlanPoint;
  thickness: Mm;
}

export interface OpeningLike {
  offset: Mm;
  width: Mm;
}

/** Clearance kept between an opening and the wall ends (corners need room for trim). */
export const OPENING_END_MARGIN_MM = 50;

export function wallLength(wall: Pick<WallLike, "a" | "b">): number {
  return distanceMm(wall.a, wall.b);
}

/** Unit direction vector from a to b. */
export function wallDirection(wall: Pick<WallLike, "a" | "b">): [number, number] {
  const len = wallLength(wall) || 1;
  return [(wall.b[0] - wall.a[0]) / len, (wall.b[1] - wall.a[1]) / len];
}

/** Point at `offset` mm from a along the wall (not rounded). */
export function pointAlongWall(wall: Pick<WallLike, "a" | "b">, offset: number): [number, number] {
  const [dx, dz] = wallDirection(wall);
  return [wall.a[0] + dx * offset, wall.a[1] + dz * offset];
}

/**
 * Projects a point onto the wall centreline. `offset` is clamped to the wall; `distance` is the
 * perpendicular distance from the point to the (clamped) projection.
 */
export function projectOntoWall(
  wall: Pick<WallLike, "a" | "b">,
  point: readonly [number, number],
): { offset: number; distance: number; point: [number, number] } {
  const len = wallLength(wall);
  const [dx, dz] = wallDirection(wall);
  const raw = (point[0] - wall.a[0]) * dx + (point[1] - wall.a[1]) * dz;
  const offset = Math.min(Math.max(raw, 0), len);
  const p = pointAlongWall(wall, offset);
  return { offset, distance: Math.hypot(point[0] - p[0], point[1] - p[1]), point: p };
}

/**
 * Places an opening of `width` centred on `centreOffset`, kept inside the wall with end margins.
 * Returns the integer-mm offset of its near edge, or null if the wall is too short.
 */
export function placeOpening(
  wall: Pick<WallLike, "a" | "b">,
  centreOffset: number,
  width: Mm,
  margin: Mm = OPENING_END_MARGIN_MM,
): Mm | null {
  const len = Math.floor(wallLength(wall));
  if (width + 2 * margin > len) return null;
  const offset = Math.round(centreOffset - width / 2);
  return Math.min(Math.max(offset, margin), len - margin - width);
}

/** Whether an opening overlaps any other opening on the same wall. */
export function openingsOverlap(a: OpeningLike, b: OpeningLike): boolean {
  return a.offset < b.offset + b.width && b.offset < a.offset + a.width;
}

/** The four corners of a wall's footprint (centreline ± thickness/2), for drawing and hit-testing. */
export function wallOutline(wall: WallLike): [number, number][] {
  const [dx, dz] = wallDirection(wall);
  const h = wall.thickness / 2;
  const nx = -dz * h;
  const nz = dx * h;
  return [
    [wall.a[0] + nx, wall.a[1] + nz],
    [wall.b[0] + nx, wall.b[1] + nz],
    [wall.b[0] - nx, wall.b[1] - nz],
    [wall.a[0] - nx, wall.a[1] - nz],
  ];
}

/** Returns a copy of the wall with its length set (point a fixed, b moved along the direction). */
export function withWallLength<T extends WallLike>(wall: T, length: Mm): T {
  const [dx, dz] = wallDirection(wall);
  return {
    ...wall,
    b: [Math.round(wall.a[0] + dx * length), Math.round(wall.a[1] + dz * length)] as PlanPoint,
  };
}

export type DoorSwing = "in-left" | "in-right" | "out-left" | "out-right" | "sliding" | "none";

/**
 * Door swing arc for drawing and clearance checks: hinge point, leaf radius and the start/end
 * angles (radians, atan2 in plan axes). "in" swings to the wall's left side (looking from a to b).
 */
export function doorSwingArc(
  wall: Pick<WallLike, "a" | "b">,
  opening: OpeningLike & { swing?: DoorSwing | undefined },
): { hinge: [number, number]; radius: number; startAngle: number; endAngle: number } | null {
  const swing = opening.swing ?? "in-left";
  if (swing === "sliding" || swing === "none") return null;
  const [dx, dz] = wallDirection(wall);
  const hingeAtStart = swing.endsWith("left");
  const hinge = pointAlongWall(
    wall,
    hingeAtStart ? opening.offset : opening.offset + opening.width,
  );
  const along = Math.atan2(dz, dx) + (hingeAtStart ? 0 : Math.PI);
  // "in" opens towards the normal (−dz, dx): the room side for walls drawn clockwise on screen
  // (how the editor's rectangle tool and the sample builder draw rooms). "out" opens the other way.
  const side = swing.startsWith("in") ? 1 : -1;
  const open = along + side * (Math.PI / 2) * (hingeAtStart ? 1 : -1);
  return {
    hinge,
    radius: opening.width,
    startAngle: Math.min(along, open),
    endAngle: Math.max(along, open),
  };
}
