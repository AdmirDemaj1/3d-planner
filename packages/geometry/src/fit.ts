import type { PlanPoint } from "./polygon.js";
import { pointInPolygon } from "./rooms.js";
import {
  type DoorSwing,
  doorSwingArc,
  pointAlongWall,
  wallDirection,
  wallLength,
  wallOutline,
} from "./walls.js";

/**
 * Fit checks (plan section 4, rule 5) shared by the browser and the server: item-to-wall and
 * item-to-item collisions on footprint polygons, ceiling height, door swing arcs, walkway
 * clearance at doors, window conflicts for wall items, and items outside every room.
 */

export type Vec2 = [number, number];

export interface FitItem {
  id: string;
  /** Bottom-centre position [x, y, z] in mm (y = elevation). */
  pos: readonly [number, number, number];
  /** Degrees around +Y. 0 = the item faces +Z (its depth runs along Z). */
  rotY: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  placement: "floor" | "wall" | "ceiling" | "on_surface" | "outdoor";
  /** Wall the item hangs on, if wall-mounted. */
  wallId?: string | null;
}

export interface FitWall {
  id: string;
  a: readonly [number, number];
  b: readonly [number, number];
  thickness: number;
}

export interface FitOpening {
  id: string;
  wallId: string;
  type: "door" | "window";
  offset: number;
  width: number;
  height: number;
  sillHeight?: number | undefined;
  swing?: DoorSwing | undefined;
}

export interface FitFloor {
  ceilingHeight: number;
  walls: readonly FitWall[];
  openings: readonly FitOpening[];
  rooms: readonly { polygon: readonly PlanPoint[] }[];
}

export type FitWarningCode =
  | "wall_collision"
  | "item_collision"
  | "blocks_door"
  | "blocks_walkway"
  | "too_tall"
  | "covers_window"
  | "outside_room";

export interface FitWarning {
  itemId: string;
  code: FitWarningCode;
  /** The other element involved (item, wall or opening id). */
  otherId?: string;
}

/** Default minimum walkway clearance (plan: 800 mm, configurable). */
export const DEFAULT_WALKWAY_MM = 800;
/** Items this low (rugs, mats) lie under furniture and never collide with it. */
export const RUG_MAX_HEIGHT_MM = 30;
/** Touching is fine: overlaps smaller than this are rounding, not collisions. */
const TOUCH_TOLERANCE_MM = 2;

/** The item's rectangle on the floor plan: 4 corners, counter-clockwise. */
export function itemFootprint(item: Pick<FitItem, "pos" | "rotY" | "widthMm" | "depthMm">): Vec2[] {
  const r = (item.rotY * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const hw = item.widthMm / 2;
  const hd = item.depthMm / 2;
  // Local (x along width, z along depth) rotated around +Y. In plan axes (x, z), a rotation by θ
  // around +Y maps (x, z) → (x cosθ + z sinθ, −x sinθ + z cosθ).
  return (
    [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ] as Vec2[]
  ).map(([x, z]) => [item.pos[0] + x * cos + z * sin, item.pos[2] - x * sin + z * cos]);
}

function axes(poly: readonly Vec2[]): Vec2[] {
  return poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    const ex = q[0] - p[0];
    const ez = q[1] - p[1];
    const len = Math.hypot(ex, ez) || 1;
    return [-ez / len, ex / len];
  });
}

/**
 * Penetration depth between two convex polygons (separating axis theorem): 0 when they do not
 * overlap, otherwise the smallest overlap along any axis (mm).
 */
export function convexOverlap(a: readonly Vec2[], b: readonly Vec2[]): number {
  let min = Infinity;
  for (const axis of [...axes(a), ...axes(b)]) {
    const project = (poly: readonly Vec2[]) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of poly) {
        const d = p[0] * axis[0] + p[1] * axis[1];
        lo = Math.min(lo, d);
        hi = Math.max(hi, d);
      }
      return [lo, hi] as const;
    };
    const [a0, a1] = project(a);
    const [b0, b1] = project(b);
    const overlap = Math.min(a1, b1) - Math.max(a0, b0);
    if (overlap <= 0) return 0;
    min = Math.min(min, overlap);
  }
  return min;
}

/** Approximates a door's swing sector as a convex polygon (hinge + arc points). */
export function doorSwingPolygon(wall: FitWall, door: FitOpening): Vec2[] | null {
  const arc = doorSwingArc(wall, door);
  if (!arc) return null;
  const pts: Vec2[] = [[arc.hinge[0], arc.hinge[1]]];
  for (let i = 0; i <= 8; i++) {
    const t = arc.startAngle + ((arc.endAngle - arc.startAngle) * i) / 8;
    pts.push([arc.hinge[0] + Math.cos(t) * arc.radius, arc.hinge[1] + Math.sin(t) * arc.radius]);
  }
  return pts;
}

/** The walkway that must stay clear in front of a door: door width × clearance, on both sides. */
export function doorWalkway(
  wall: FitWall,
  door: FitOpening,
  clearanceMm = DEFAULT_WALKWAY_MM,
): Vec2[] {
  const [dx, dz] = wallDirection(wall);
  const nx = -dz;
  const nz = dx;
  const a = pointAlongWall(wall, door.offset);
  const b = pointAlongWall(wall, door.offset + door.width);
  return [
    [a[0] + nx * clearanceMm, a[1] + nz * clearanceMm],
    [b[0] + nx * clearanceMm, b[1] + nz * clearanceMm],
    [b[0] - nx * clearanceMm, b[1] - nz * clearanceMm],
    [a[0] - nx * clearanceMm, a[1] - nz * clearanceMm],
  ];
}

function verticalOverlap(a: FitItem, b: FitItem): boolean {
  return (
    a.pos[1] < b.pos[1] + b.heightMm - TOUCH_TOLERANCE_MM &&
    b.pos[1] < a.pos[1] + a.heightMm - TOUCH_TOLERANCE_MM
  );
}

const isRug = (i: FitItem) => i.placement === "floor" && i.heightMm <= RUG_MAX_HEIGHT_MM;
const onFloor = (i: FitItem) => (i.placement === "floor" || i.placement === "outdoor") && !isRug(i);

/** Runs every fit check and returns the warnings, grouped by nothing (one per problem). */
export function checkFit(
  floor: FitFloor,
  items: readonly FitItem[],
  clearanceMm = DEFAULT_WALKWAY_MM,
): FitWarning[] {
  const warnings: FitWarning[] = [];
  const footprints = new Map(items.map((i) => [i.id, itemFootprint(i)]));
  const wallsById = new Map(floor.walls.map((w) => [w.id, w]));

  for (const item of items) {
    const fp = footprints.get(item.id)!;

    if (item.pos[1] + item.heightMm > floor.ceilingHeight + TOUCH_TOLERANCE_MM) {
      warnings.push({ itemId: item.id, code: "too_tall" });
    }

    // Walls: anything except a wall item on its own wall.
    if (item.placement !== "ceiling") {
      for (const wall of floor.walls) {
        if (item.wallId === wall.id) continue;
        if (convexOverlap(fp, wallOutline(wall)) > TOUCH_TOLERANCE_MM) {
          warnings.push({ itemId: item.id, code: "wall_collision", otherId: wall.id });
          break;
        }
      }
    }

    // Doors: floor items must not sit in a door's swing or its walkway.
    if (onFloor(item)) {
      for (const door of floor.openings) {
        if (door.type !== "door") continue;
        const wall = wallsById.get(door.wallId);
        if (!wall) continue;
        const swing = doorSwingPolygon(wall, door);
        if (swing && convexOverlap(fp, swing) > TOUCH_TOLERANCE_MM) {
          warnings.push({ itemId: item.id, code: "blocks_door", otherId: door.id });
        } else if (convexOverlap(fp, doorWalkway(wall, door, clearanceMm)) > TOUCH_TOLERANCE_MM) {
          warnings.push({ itemId: item.id, code: "blocks_walkway", otherId: door.id });
        }
      }
    }

    // Wall items must not cover a window on their wall.
    if (item.placement === "wall" && item.wallId) {
      const wall = wallsById.get(item.wallId);
      for (const win of floor.openings) {
        if (!wall || win.type !== "window" || win.wallId !== wall.id) continue;
        const along = (p: Vec2) => {
          const [dx, dz] = wallDirection(wall);
          return (p[0] - wall.a[0]) * dx + (p[1] - wall.a[1]) * dz;
        };
        const ts = fp.map(along);
        const lo = Math.min(...ts);
        const hi = Math.max(...ts);
        const sill = win.sillHeight ?? 0;
        const horizontal = lo < win.offset + win.width && win.offset < hi;
        const vertical = item.pos[1] < sill + win.height && sill < item.pos[1] + item.heightMm;
        if (horizontal && vertical)
          warnings.push({ itemId: item.id, code: "covers_window", otherId: win.id });
      }
    }

    // Outside every room (centre not inside any room polygon).
    if (floor.rooms.length > 0 && item.placement !== "outdoor") {
      const centre: Vec2 = [item.pos[0], item.pos[2]];
      if (!floor.rooms.some((r) => pointInPolygon(centre, r.polygon))) {
        warnings.push({ itemId: item.id, code: "outside_room" });
      }
    }
  }

  // Item-to-item collisions (rugs excepted; stacked items on surfaces do not overlap vertically).
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      if (isRug(a) || isRug(b)) continue;
      if (!verticalOverlap(a, b)) continue;
      if (convexOverlap(footprints.get(a.id)!, footprints.get(b.id)!) > TOUCH_TOLERANCE_MM) {
        warnings.push({ itemId: a.id, code: "item_collision", otherId: b.id });
        warnings.push({ itemId: b.id, code: "item_collision", otherId: a.id });
      }
    }
  }
  return warnings;
}

/** Ray from `origin` along unit `dir`: distance to segment p–q, or null if it misses. */
function rayToSegment(origin: Vec2, dir: Vec2, p: Vec2, q: Vec2): number | null {
  const ex = q[0] - p[0];
  const ez = q[1] - p[1];
  const denom = dir[0] * ez - dir[1] * ex;
  if (Math.abs(denom) < 1e-9) return null;
  const wx = p[0] - origin[0];
  const wz = p[1] - origin[1];
  const t = (wx * ez - wz * ex) / denom;
  const u = (wx * dir[1] - wz * dir[0]) / denom;
  return t >= 0 && u >= 0 && u <= 1 ? t : null;
}

export interface WallDistance {
  /** Edge midpoint the distance is measured from. */
  from: Vec2;
  to: Vec2;
  distanceMm: number;
}

/**
 * Distances from each side of the item's footprint straight out to the nearest wall face (the
 * "distance-to-wall labels while dragging"). Sides that hit no wall within `maxMm` are omitted.
 */
export function distancesToWalls(
  item: Pick<FitItem, "pos" | "rotY" | "widthMm" | "depthMm">,
  walls: readonly FitWall[],
  maxMm = 10_000,
): WallDistance[] {
  const fp = itemFootprint(item);
  const faces = walls.flatMap((w) => {
    const o = wallOutline({ a: [w.a[0], w.a[1]], b: [w.b[0], w.b[1]], thickness: w.thickness });
    return o.map((p, i) => [p, o[(i + 1) % o.length]!] as [Vec2, Vec2]);
  });
  const out: WallDistance[] = [];
  for (let i = 0; i < 4; i++) {
    const p = fp[i]!;
    const q = fp[(i + 1) % 4]!;
    const mid: Vec2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    // Outward normal of a counter-clockwise polygon edge.
    const dir: Vec2 = [(q[1] - p[1]) / len, -(q[0] - p[0]) / len];
    let best = Infinity;
    for (const [a, b] of faces) {
      const t = rayToSegment(mid, dir, a, b);
      if (t !== null && t < best) best = t;
    }
    if (best <= maxMm) {
      out.push({
        from: mid,
        to: [mid[0] + dir[0] * best, mid[1] + dir[1] * best],
        distanceMm: Math.round(best),
      });
    }
  }
  return out;
}

/**
 * Places a wall-mounted item against a wall: back flush with the room-side face, centred at
 * `alongMm` from point a, facing into the room (towards `roomPoint`).
 */
export function mountOnWall(
  wall: FitWall,
  alongMm: number,
  depthMm: number,
  roomPoint: readonly [number, number],
): { x: number; z: number; rotY: number } {
  const [dx, dz] = wallDirection(wall);
  let nx = -dz;
  let nz = dx;
  const c = pointAlongWall(wall, Math.min(Math.max(alongMm, 0), wallLength(wall)));
  // Flip the normal to point to the room side.
  if ((roomPoint[0] - c[0]) * nx + (roomPoint[1] - c[1]) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  const off = wall.thickness / 2 + depthMm / 2;
  // Facing +Z at rotY 0, so rotate +Z onto the normal: rotY = atan2(nx, nz).
  const rotY = ((Math.atan2(nx, nz) * 180) / Math.PI + 360) % 360;
  return { x: c[0] + nx * off, z: c[1] + nz * off, rotY: Math.round(rotY * 100) / 100 };
}

/** Area of the item footprint in m² (for summaries). */
export function footprintAreaM2(item: Pick<FitItem, "widthMm" | "depthMm">): number {
  return (item.widthMm * item.depthMm) / 1_000_000;
}
