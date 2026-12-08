import {
  type PlanPoint,
  detectRooms,
  placeOpening,
  projectOntoWall,
  splitSegments,
  syncRooms,
} from "@homecraft/geometry";
import {
  type DoorSwing,
  type RoomType,
  SCHEMA_VERSION,
  type Scene,
  scene as sceneSchema,
} from "@homecraft/scene-schema";

/**
 * Builds a valid scene from a simple description: axis-aligned rooms (rectangles) plus doors and
 * windows placed by a point on a wall. Walls are derived from the room edges (shared edges become
 * one interior wall), and rooms are detected with the same geometry code the editor uses, so a
 * sample opened in the editor behaves exactly like a hand-drawn plan.
 */

export interface RoomSpec {
  type: RoomType;
  name: string;
  /** x, z, width, depth in mm */
  rect: [number, number, number, number];
}

export interface OpeningSpec {
  type: "door" | "window";
  /** A point on the wall centreline; the opening is centred there. */
  at: [number, number];
  width: number;
  height?: number;
  sillHeight?: number;
  swing?: DoorSwing;
}

export interface PlanSpec {
  ceilingHeight?: number;
  rooms: RoomSpec[];
  openings: OpeningSpec[];
}

export const EXTERIOR_WALL_MM = 200;
export const INTERIOR_WALL_MM = 100;

const edgesOf = ([x, z, w, d]: RoomSpec["rect"]): [[number, number], [number, number]][] => [
  [
    [x, z],
    [x + w, z],
  ],
  [
    [x + w, z],
    [x + w, z + d],
  ],
  [
    [x + w, z + d],
    [x, z + d],
  ],
  [
    [x, z + d],
    [x, z],
  ],
];

function onEdge(p: [number, number], [a, b]: [[number, number], [number, number]]): boolean {
  const minX = Math.min(a[0], b[0]);
  const maxX = Math.max(a[0], b[0]);
  const minZ = Math.min(a[1], b[1]);
  const maxZ = Math.max(a[1], b[1]);
  return (
    p[0] >= minX &&
    p[0] <= maxX &&
    p[1] >= minZ &&
    p[1] <= maxZ &&
    (a[0] === b[0] ? p[0] === a[0] : p[1] === a[1])
  );
}

export function buildPlan(spec: PlanSpec): Scene {
  const ceilingHeight = spec.ceilingHeight ?? 2700;
  const roomEdges = spec.rooms.map((r) => edgesOf(r.rect));
  const atomic = splitSegments(roomEdges.flat().map(([a, b]) => ({ a, b })));

  // Deduplicate shared edges; a segment used by two rooms is an interior wall.
  const walls = new Map<string, { a: PlanPoint; b: PlanPoint; uses: number }>();
  for (const s of atomic) {
    const a: PlanPoint = [Math.round(s.a[0]), Math.round(s.a[1])];
    const b: PlanPoint = [Math.round(s.b[0]), Math.round(s.b[1])];
    const k = [a.join(","), b.join(",")].sort().join("|");
    const existing = walls.get(k);
    if (existing) existing.uses++;
    else walls.set(k, { a, b, uses: 1 });
  }
  const wallList = [...walls.values()].map((w, i) => ({
    id: `w${i + 1}`,
    a: w.a,
    b: w.b,
    thickness: w.uses > 1 ? INTERIOR_WALL_MM : EXTERIOR_WALL_MM,
  }));

  const specRooms = spec.rooms.map((r, i) => {
    const [x, z, w, d] = r.rect;
    return {
      id: `r${i + 1}`,
      type: r.type,
      name: r.name,
      polygon: [
        [x, z],
        [x + w, z],
        [x + w, z + d],
        [x, z + d],
      ] as PlanPoint[],
    };
  });
  const rooms = syncRooms(specRooms, detectRooms(wallList), (polygon, i) => ({
    id: `rx${i + 1}`,
    type: "other" as RoomType,
    name: "",
    polygon,
  }));

  const openings = spec.openings.map((o, i) => {
    const wall = wallList.find((w) =>
      onEdge(o.at, [w.a as [number, number], w.b as [number, number]]),
    );
    if (!wall) throw new Error(`Opening ${i + 1} at ${o.at.join(",")} is not on a wall`);
    const { offset } = projectOntoWall(wall, o.at);
    const placed = placeOpening(wall, offset, o.width);
    if (placed === null) throw new Error(`Opening ${i + 1} does not fit its wall`);
    const isDoor = o.type === "door";
    return {
      id: `${isDoor ? "d" : "o"}${i + 1}`,
      wallId: wall.id,
      type: o.type,
      offset: placed,
      width: o.width,
      height: o.height ?? (isDoor ? 2100 : 1200),
      ...(isDoor
        ? { swing: o.swing ?? ("in-left" as DoorSwing) }
        : { sillHeight: o.sillHeight ?? 900 }),
    };
  });

  return sceneSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    units: "mm",
    floors: [
      {
        id: "f1",
        name: "Ground floor",
        level: 0,
        ceilingHeight,
        walls: wallList,
        openings,
        rooms: rooms.map(({ id, type, name, polygon }) => ({
          id,
          type,
          ...(name ? { name } : {}),
          polygon,
        })),
        items: [],
      },
    ],
  });
}
