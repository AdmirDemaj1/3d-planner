import {
  type PlanPoint,
  detectRooms,
  openingsOverlap,
  placeOpening,
  syncRooms,
  wallLength,
  withWallLength,
} from "@homecraft/geometry";
import type {
  CustomItem,
  DoorSwing,
  Floor,
  Opening,
  PlacedItem,
  Room,
  RoomType,
  Scene,
} from "@homecraft/scene-schema";

/**
 * Every planner edit is a Command: a pure function from scene to scene. Undo/redo keeps the
 * previous scenes (snapshots), so every action is reversible by construction. After each command
 * the floor is normalised: rooms are re-detected from the walls (keeping names and types),
 * openings on deleted walls are removed, and openings that no longer fit are re-placed or removed.
 */

export type Pt = [number, number];

export type Command =
  | { type: "addWalls"; points: Pt[]; closed: boolean; thickness: number }
  | { type: "updateWall"; id: string; length?: number; thickness?: number }
  | { type: "moveVertex"; from: Pt; to: Pt }
  | { type: "deleteWall"; id: string }
  | {
      type: "addOpening";
      wallId: string;
      kind: "door" | "window";
      centreOffset: number;
      width: number;
      height: number;
      sillHeight?: number;
      swing?: DoorSwing;
    }
  | {
      type: "updateOpening";
      id: string;
      patch: Partial<Pick<Opening, "width" | "height" | "sillHeight" | "swing" | "offset">>;
    }
  | { type: "deleteOpening"; id: string }
  | { type: "updateRoom"; id: string; patch: { name?: string; type?: RoomType } }
  | { type: "setCeilingHeight"; value: number }
  // --- furnishing (Sprint 7) ---
  | {
      type: "addItem";
      /** A catalog variant, or (exclusive) the shopper's own item. */
      variantId?: string;
      custom?: CustomItem;
      pos: [number, number, number];
      rotY: number;
      wallId?: string | null;
    }
  | {
      type: "moveItem";
      id: string;
      pos: [number, number, number];
      rotY?: number;
      wallId?: string | null;
    }
  | { type: "rotateItem"; id: string; rotY: number }
  | { type: "deleteItem"; id: string }
  | { type: "setItemLocked"; id: string; locked: boolean }
  | { type: "swapVariant"; id: string; variantId: string }
  /** Several item changes at once (an accepted assistant diff): one undo step. */
  | { type: "applyDiff"; ops: DiffOp[] }
  | { type: "setRoomFloor"; id: string; material: string }
  | { type: "setWallMaterial"; ids: string[]; material: string };

export interface DiffOp {
  op: "add" | "remove" | "replace" | "move";
  itemId: string;
  variantId?: string | undefined;
  pos?: [number, number, number] | undefined;
  rotY?: number | undefined;
  wallId?: string | null | undefined;
}

export const MIN_WALL_MM = 100;
export const MIN_CEILING_MM = 2000;
export const MAX_CEILING_MM = 8000;
const SAME_POINT_MM = 1;

const same = (p: readonly [number, number], q: readonly [number, number]) =>
  Math.abs(p[0] - q[0]) <= SAME_POINT_MM && Math.abs(p[1] - q[1]) <= SAME_POINT_MM;
const round = (p: readonly [number, number]): Pt => [Math.round(p[0]), Math.round(p[1])];

/** Rotation normalised to [0, 360) with 0.01° precision. */
export function normalizeRotation(deg: number): number {
  const r = Math.round((((deg % 360) + 360) % 360) * 100) / 100;
  return r >= 360 ? 0 : r;
}

const roundPos = (p: readonly [number, number, number]): [number, number, number] => [
  Math.round(p[0]),
  Math.max(0, Math.round(p[1])),
  Math.round(p[2]),
];

/** Applies `fn` to an unlocked item; locked items cannot be moved, rotated or deleted. */
function updateItem(
  floor: Floor,
  id: string,
  fn: (item: PlacedItem) => PlacedItem | null,
  allowLocked = false,
): Floor {
  const item = floor.items.find((i) => i.id === id);
  if (!item || (item.locked && !allowLocked)) return floor;
  const next = fn(item);
  if (next === item) return floor;
  return {
    ...floor,
    items: next
      ? floor.items.map((i) => (i.id === id ? next : i))
      : floor.items.filter((i) => i.id !== id),
  };
}

/** Allocates ids not used anywhere on the floor (`w1`, `w2`, …). */
function idAllocator(floor: Floor) {
  const used = new Set<string>([
    ...floor.walls.map((w) => w.id),
    ...floor.openings.map((o) => o.id),
    ...floor.rooms.map((r) => r.id),
    ...floor.items.map((i) => i.id),
  ]);
  return (prefix: string) => {
    let n = 1;
    while (used.has(`${prefix}${n}`)) n++;
    used.add(`${prefix}${n}`);
    return `${prefix}${n}`;
  };
}

/** Re-detects rooms and repairs openings after the walls changed. */
export function normalizeFloor(floor: Floor): Floor {
  const walls = floor.walls.filter((w) => wallLength(w) >= MIN_WALL_MM);
  const byId = new Map(walls.map((w) => [w.id, w]));

  const openings: Opening[] = [];
  for (const o of floor.openings) {
    const wall = byId.get(o.wallId);
    if (!wall) continue;
    const len = wallLength(wall);
    let offset = o.offset;
    if (offset + o.width > len) {
      const placed = placeOpening(wall, offset + o.width / 2, o.width);
      if (placed === null) continue;
      offset = placed;
    }
    const height = Math.min(o.height, floor.ceilingHeight - (o.sillHeight ?? 0));
    if (height <= 0) continue;
    openings.push({ ...o, offset, height });
  }

  const nextId = idAllocator({ ...floor, rooms: [] });
  const rooms = syncRooms(floor.rooms, detectRooms(walls), (polygon) => ({
    id: nextId("r"),
    type: "other" as RoomType,
    polygon: polygon as Room["polygon"],
  })).map((r) => ({ ...r, polygon: r.polygon.map((p) => [p[0], p[1]] as [number, number]) }));

  return { ...floor, walls, openings, rooms };
}

function applyToFloor(floor: Floor, cmd: Command): Floor {
  switch (cmd.type) {
    case "addWalls": {
      const nextId = idAllocator(floor);
      const pts = cmd.points.map(round);
      const segments: [Pt, Pt][] = [];
      for (let i = 0; i < pts.length - 1; i++) segments.push([pts[i]!, pts[i + 1]!]);
      if (cmd.closed && pts.length > 2) segments.push([pts[pts.length - 1]!, pts[0]!]);
      const added = segments
        .filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) >= MIN_WALL_MM)
        .map(([a, b]) => ({
          id: nextId("w"),
          a: a as PlanPoint as Pt,
          b: b as Pt,
          thickness: cmd.thickness,
        }));
      if (added.length === 0) return floor;
      return { ...floor, walls: [...floor.walls, ...added] };
    }
    case "updateWall": {
      const wall = floor.walls.find((w) => w.id === cmd.id);
      if (!wall) return floor;
      let next: Floor = floor;
      if (
        cmd.length !== undefined &&
        cmd.length >= MIN_WALL_MM &&
        Math.round(cmd.length) !== Math.round(wallLength(wall))
      ) {
        // Keep point a; move b — and every wall joined at b, so rooms stay closed.
        const resized = withWallLength(wall, Math.round(cmd.length));
        next = applyToFloor(next, { type: "moveVertex", from: wall.b, to: resized.b });
      }
      if (cmd.thickness !== undefined && cmd.thickness >= 20 && cmd.thickness <= 1000) {
        next = {
          ...next,
          walls: next.walls.map((w) =>
            w.id === cmd.id ? { ...w, thickness: Math.round(cmd.thickness!) } : w,
          ),
        };
      }
      return next;
    }
    case "moveVertex": {
      const to = round(cmd.to);
      if (same(cmd.from, to)) return floor;
      let moved = false;
      const walls = floor.walls.map((w) => {
        const a = same(w.a, cmd.from) ? to : w.a;
        const b = same(w.b, cmd.from) ? to : w.b;
        if (a !== w.a || b !== w.b) moved = true;
        return a === w.a && b === w.b ? w : { ...w, a: a as Pt, b: b as Pt };
      });
      return moved ? { ...floor, walls } : floor;
    }
    case "deleteWall":
      if (!floor.walls.some((w) => w.id === cmd.id)) return floor;
      return {
        ...floor,
        walls: floor.walls.filter((w) => w.id !== cmd.id),
        openings: floor.openings.filter((o) => o.wallId !== cmd.id),
      };
    case "addOpening": {
      const wall = floor.walls.find((w) => w.id === cmd.wallId);
      if (!wall) return floor;
      const offset = placeOpening(wall, cmd.centreOffset, cmd.width);
      if (offset === null) return floor;
      const candidate = { offset, width: cmd.width };
      if (floor.openings.some((o) => o.wallId === wall.id && openingsOverlap(o, candidate)))
        return floor;
      const nextId = idAllocator(floor);
      const opening: Opening =
        cmd.kind === "door"
          ? {
              id: nextId("d"),
              wallId: wall.id,
              type: "door",
              offset,
              width: cmd.width,
              height: cmd.height,
              swing: cmd.swing ?? "in-left",
            }
          : {
              id: nextId("o"),
              wallId: wall.id,
              type: "window",
              offset,
              width: cmd.width,
              height: cmd.height,
              sillHeight: cmd.sillHeight ?? 900,
            };
      return { ...floor, openings: [...floor.openings, opening] };
    }
    case "updateOpening": {
      const current = floor.openings.find((o) => o.id === cmd.id);
      if (!current) return floor;
      const wall = floor.walls.find((w) => w.id === current.wallId)!;
      const next = { ...current, ...cmd.patch };
      next.width = Math.round(Math.max(300, next.width));
      next.height = Math.round(Math.max(300, next.height));
      if (next.sillHeight !== undefined) next.sillHeight = Math.round(Math.max(0, next.sillHeight));
      const offset = placeOpening(wall, next.offset + next.width / 2, next.width);
      if (offset === null) return floor;
      next.offset = offset;
      if (
        floor.openings.some(
          (o) => o.id !== cmd.id && o.wallId === wall.id && openingsOverlap(o, next),
        )
      )
        return floor;
      return { ...floor, openings: floor.openings.map((o) => (o.id === cmd.id ? next : o)) };
    }
    case "deleteOpening":
      if (!floor.openings.some((o) => o.id === cmd.id)) return floor;
      return { ...floor, openings: floor.openings.filter((o) => o.id !== cmd.id) };
    case "updateRoom":
      return {
        ...floor,
        rooms: floor.rooms.map((r) => {
          if (r.id !== cmd.id) return r;
          const { name, type } = cmd.patch;
          const next: Room = { ...r, ...(type ? { type } : {}) };
          if (name !== undefined) {
            if (name.trim()) next.name = name.trim().slice(0, 80);
            else delete next.name;
          }
          return next;
        }),
      };
    case "applyDiff": {
      let items = [...floor.items];
      const nextId = idAllocator(floor);
      for (const o of cmd.ops) {
        const current = items.find((i) => i.id === o.itemId);
        if (o.op === "add") {
          if (!o.variantId || !o.pos) continue;
          const id = items.some((i) => i.id === o.itemId) ? nextId("i") : o.itemId;
          items.push({
            id,
            variantId: o.variantId,
            pos: roundPos(o.pos),
            rotY: normalizeRotation(o.rotY ?? 0),
            ...(o.wallId ? { wallId: o.wallId } : {}),
          });
          continue;
        }
        if (!current || current.locked) continue;
        if (o.op === "remove") items = items.filter((i) => i.id !== o.itemId);
        else {
          const next: PlacedItem = {
            ...current,
            ...(o.pos ? { pos: roundPos(o.pos) } : {}),
            ...(o.rotY !== undefined ? { rotY: normalizeRotation(o.rotY) } : {}),
            ...(o.op === "replace" && o.variantId && !current.custom
              ? { variantId: o.variantId }
              : {}),
          };
          if (o.wallId !== undefined) {
            if (o.wallId) next.wallId = o.wallId;
            else delete next.wallId;
          }
          items = items.map((i) => (i.id === o.itemId ? next : i));
        }
      }
      return { ...floor, items };
    }
    case "addItem": {
      if (!cmd.custom === !cmd.variantId) return floor; // exactly one is required
      const nextId = idAllocator(floor);
      const item: PlacedItem = {
        id: nextId("i"),
        ...(cmd.custom ? { custom: cmd.custom } : { variantId: cmd.variantId! }),
        pos: roundPos(cmd.pos),
        rotY: normalizeRotation(cmd.rotY),
        ...(cmd.wallId ? { wallId: cmd.wallId } : {}),
      };
      return { ...floor, items: [...floor.items, item] };
    }
    case "moveItem":
      return updateItem(floor, cmd.id, (item) => {
        const next: PlacedItem = { ...item, pos: roundPos(cmd.pos) };
        if (cmd.rotY !== undefined) next.rotY = normalizeRotation(cmd.rotY);
        if (cmd.wallId !== undefined) {
          if (cmd.wallId) next.wallId = cmd.wallId;
          else delete next.wallId;
        }
        const same =
          next.pos.every((v, i) => v === item.pos[i]) &&
          next.rotY === item.rotY &&
          next.wallId === item.wallId;
        return same ? item : next;
      });
    case "rotateItem":
      return updateItem(floor, cmd.id, (item) => {
        const rotY = normalizeRotation(cmd.rotY);
        return rotY === item.rotY ? item : { ...item, rotY };
      });
    case "deleteItem":
      return updateItem(floor, cmd.id, () => null);
    case "setItemLocked":
      return updateItem(
        floor,
        cmd.id,
        (item) => {
          if (!!item.locked === cmd.locked) return item;
          const next = { ...item };
          if (cmd.locked) next.locked = true;
          else delete next.locked;
          return next;
        },
        true,
      );
    case "swapVariant":
      return updateItem(
        floor,
        cmd.id,
        // Own items have no variants to swap between.
        (item) =>
          item.custom || item.variantId === cmd.variantId
            ? item
            : { ...item, variantId: cmd.variantId },
        true,
      );
    case "setRoomFloor":
      return {
        ...floor,
        rooms: floor.rooms.map((r) =>
          r.id === cmd.id && r.floorMaterial !== cmd.material
            ? { ...r, floorMaterial: cmd.material }
            : r,
        ),
      };
    case "setWallMaterial": {
      const ids = new Set(cmd.ids);
      if (!floor.walls.some((w) => ids.has(w.id) && w.material !== cmd.material)) return floor;
      return {
        ...floor,
        walls: floor.walls.map((w) => (ids.has(w.id) ? { ...w, material: cmd.material } : w)),
      };
    }
    case "setCeilingHeight": {
      const value = Math.round(Math.min(MAX_CEILING_MM, Math.max(MIN_CEILING_MM, cmd.value)));
      return value === floor.ceilingHeight ? floor : { ...floor, ceilingHeight: value };
    }
  }
}

/** Applies a command to floor `floorIndex`. Returns the same scene object if nothing changed. */
export function applyCommand(scene: Scene, cmd: Command, floorIndex = 0): Scene {
  const floor = scene.floors[floorIndex];
  if (!floor) return scene;
  const next = applyToFloor(floor, cmd);
  if (next === floor) return scene;
  const normalized = normalizeFloor(next);
  return { ...scene, floors: scene.floors.map((f, i) => (i === floorIndex ? normalized : f)) };
}

/** All distinct wall endpoints (snap targets and drag handles). */
export function vertices(floor: Floor): Pt[] {
  const out: Pt[] = [];
  for (const w of floor.walls) {
    for (const p of [w.a, w.b]) if (!out.some((q) => same(p, q))) out.push([p[0], p[1]]);
  }
  return out;
}
