import {
  type FitItem,
  type FitWall,
  itemFootprint,
  mountOnWall,
  pointInPolygon,
  wallLength,
} from "@homecraft/geometry";
import type { Floor, PlacedItem } from "@homecraft/scene-schema";

/**
 * Placement rules by category (plan section 4, rule 6), as pure functions:
 *  - floor / outdoor: on the floor; snaps flush against a nearby wall (back to the wall) and
 *    against neighbouring items
 *  - wall: hangs on the nearest wall at a sensible height, facing into the room
 *  - ceiling: hangs from the ceiling
 *  - on_surface: sits on top of the item underneath (table, shelf), or the floor
 */

export type Placement = FitItem["placement"];

export interface VariantSize {
  widthMm: number;
  depthMm: number;
  heightMm: number;
  placement: Placement;
}

export interface Placed {
  pos: [number, number, number];
  rotY: number;
  wallId: string | null;
}

/** How close (mm) an item's back must be to a wall face before it snaps flush and aligns. */
export const WALL_SNAP_MM = 150;
/** How close (mm) two item edges must be before they snap together. */
export const ITEM_SNAP_MM = 60;
/** Default bottom height of wall-mounted items (mirrors, shelves, curtains start lower/higher in UI). */
export const WALL_ITEM_BOTTOM_MM = 1200;

/** Size of a placed (or about to be placed) item: its catalog variant's, or its own. */
export type ItemRef = Pick<PlacedItem, "variantId" | "custom">;
type Sizes = (item: ItemRef) => VariantSize | undefined;

function distToSegment(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2));
  return {
    distance: Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t)),
    along: t * Math.sqrt(len2),
  };
}

function nearestWall(
  floor: Floor,
  point: readonly [number, number],
): { wall: FitWall; distance: number; along: number } | null {
  let best: { wall: FitWall; distance: number; along: number } | null = null;
  for (const w of floor.walls) {
    const d = distToSegment(point, w.a, w.b);
    if (!best || d.distance < best.distance) best = { wall: w, ...d };
  }
  return best;
}

/** A point inside the room the item is in (to know which side of a wall faces the room). */
function roomSide(floor: Floor, point: readonly [number, number]): [number, number] {
  const room = floor.rooms.find((r) => pointInPolygon(point, r.polygon));
  if (!room) return [point[0], point[1]];
  const xs = room.polygon.map((p) => p[0]);
  const zs = room.polygon.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
}

function aabb(poly: [number, number][]) {
  const xs = poly.map((p) => p[0]);
  const zs = poly.map((p) => p[1]);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs),
  };
}

const axisAligned = (rot: number) =>
  Math.abs(((rot % 90) + 90) % 90) < 0.5 || Math.abs((((rot % 90) + 90) % 90) - 90) < 0.5;

/** Shifts a floor item so its edges touch neighbouring items' edges when they are within ITEM_SNAP_MM. */
function snapToItems(
  pos: [number, number, number],
  rotY: number,
  size: VariantSize,
  floor: Floor,
  sizes: Sizes,
  ignoreId: string | null,
): [number, number, number] {
  if (!axisAligned(rotY)) return pos;
  const me = aabb(itemFootprint({ pos, rotY, widthMm: size.widthMm, depthMm: size.depthMm }));
  let dx = 0;
  let dz = 0;
  let bestX = ITEM_SNAP_MM;
  let bestZ = ITEM_SNAP_MM;
  for (const other of floor.items) {
    if (other.id === ignoreId || !axisAligned(other.rotY)) continue;
    const s = sizes(other);
    if (!s || s.placement !== "floor") continue;
    const o = aabb(
      itemFootprint({ pos: other.pos, rotY: other.rotY, widthMm: s.widthMm, depthMm: s.depthMm }),
    );
    const overlapZ = me.minZ < o.maxZ && o.minZ < me.maxZ;
    const overlapX = me.minX < o.maxX && o.minX < me.maxX;
    if (overlapZ) {
      for (const gap of [o.minX - me.maxX, o.maxX - me.minX]) {
        if (Math.abs(gap) < bestX && Math.abs(gap) > 0) {
          bestX = Math.abs(gap);
          dx = gap;
        }
      }
    }
    if (overlapX) {
      for (const gap of [o.minZ - me.maxZ, o.maxZ - me.minZ]) {
        if (Math.abs(gap) < bestZ && Math.abs(gap) > 0) {
          bestZ = Math.abs(gap);
          dz = gap;
        }
      }
    }
  }
  // Only snap gaps that would bring edges together, not overlaps that would push through.
  return [pos[0] + dx, pos[1], pos[2] + dz];
}

/**
 * Where an item of `size` lands when dropped or dragged to plan point `point`, following its
 * placement rule. `currentRotY` is kept for floor items that do not snap to a wall.
 */
export function placeItem(
  size: VariantSize,
  point: readonly [number, number],
  floor: Floor,
  sizes: Sizes,
  options: { currentRotY?: number; ignoreId?: string | null; snap?: boolean } = {},
): Placed {
  const rot = options.currentRotY ?? 0;
  const snap = options.snap ?? true;
  const ceiling = floor.ceilingHeight;

  if (size.placement === "wall") {
    const near = nearestWall(floor, point);
    if (near) {
      const along = Math.min(
        Math.max(near.along, size.widthMm / 2),
        wallLength(near.wall) - size.widthMm / 2,
      );
      const m = mountOnWall(near.wall, along, size.depthMm, roomSide(floor, point));
      const y = Math.max(0, Math.min(WALL_ITEM_BOTTOM_MM, ceiling - size.heightMm - 50));
      return { pos: [m.x, y, m.z], rotY: m.rotY, wallId: near.wall.id };
    }
  }

  if (size.placement === "ceiling") {
    return {
      pos: [point[0], Math.max(0, ceiling - size.heightMm), point[1]],
      rotY: rot,
      wallId: null,
    };
  }

  if (size.placement === "on_surface") {
    // Highest item underneath whose footprint contains the point.
    let y = 0;
    for (const other of floor.items) {
      if (other.id === options.ignoreId) continue;
      const s = sizes(other);
      if (!s || s.placement === "ceiling" || s.placement === "wall") continue;
      const fp = itemFootprint({
        pos: other.pos,
        rotY: other.rotY,
        widthMm: s.widthMm,
        depthMm: s.depthMm,
      });
      if (pointInPolygon(point, fp)) y = Math.max(y, other.pos[1] + s.heightMm);
    }
    return { pos: [point[0], y, point[1]], rotY: rot, wallId: null };
  }

  // Floor / outdoor: snap flush to a nearby wall, back to the wall.
  if (snap) {
    const near = nearestWall(floor, point);
    if (near && near.distance - near.wall.thickness / 2 - size.depthMm / 2 <= WALL_SNAP_MM) {
      const along = Math.min(
        Math.max(near.along, size.widthMm / 2),
        wallLength(near.wall) - size.widthMm / 2,
      );
      const m = mountOnWall(near.wall, along, size.depthMm, roomSide(floor, point));
      const pos = snapToItems([m.x, 0, m.z], m.rotY, size, floor, sizes, options.ignoreId ?? null);
      return { pos, rotY: m.rotY, wallId: null };
    }
    return {
      pos: snapToItems([point[0], 0, point[1]], rot, size, floor, sizes, options.ignoreId ?? null),
      rotY: rot,
      wallId: null,
    };
  }
  return { pos: [point[0], 0, point[1]], rotY: rot, wallId: null };
}

/** Fit-check input for the items whose sizes are known. */
export function fitItems(items: readonly PlacedItem[], sizes: Sizes): FitItem[] {
  return items.flatMap((i) => {
    const s = sizes(i);
    return s
      ? [
          {
            id: i.id,
            pos: i.pos,
            rotY: i.rotY,
            widthMm: s.widthMm,
            depthMm: s.depthMm,
            heightMm: s.heightMm,
            placement: s.placement,
            wallId: i.wallId ?? null,
          },
        ]
      : [];
  });
}
