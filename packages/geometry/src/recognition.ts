import { type PlanPoint, polygonAreaMm2 } from "./polygon.js";
import { type DetectedRoom, detectRooms, pointInPolygon, polygonCentroid } from "./rooms.js";
import { openingsOverlap, placeOpening, wallLength } from "./walls.js";

/**
 * Turning a recognised floor plan (pixels) into plan geometry (integer mm) once the scale is
 * known. This is the only place pixel lengths become millimetres (rule 1); the browser preview and
 * the API use the same function, so what the user checked is what gets saved.
 */

export interface RecognizedPlanLike {
  walls: readonly {
    id: string;
    a: readonly [number, number];
    b: readonly [number, number];
    thicknessPx: number;
  }[];
  openings: readonly {
    id: string;
    wallId: string;
    type: "door" | "window";
    offsetPx: number;
    widthPx: number;
    swing?: string | null | undefined;
  }[];
  rooms: readonly {
    id: string;
    polygon: readonly (readonly [number, number])[];
    type: string;
    name?: string | null | undefined;
  }[];
}

export type CalibrationSource = "dimension_text" | "user_line";

export interface PlanFromPixelsOptions {
  mmPerPx: number;
  ceilingHeight?: number;
  /** Walls the user removed in the review step. */
  excludeWallIds?: readonly string[];
}

export interface PlanGeometry {
  walls: { id: string; a: PlanPoint; b: PlanPoint; thickness: number }[];
  openings: {
    id: string;
    wallId: string;
    type: "door" | "window";
    offset: number;
    width: number;
    height: number;
    sillHeight?: number;
    swing?: DoorSwingLike;
  }[];
  rooms: { id: string; type: RoomTypeLike; name?: string; polygon: PlanPoint[] }[];
}

type DoorSwingLike = "in-left" | "in-right" | "out-left" | "out-right" | "sliding" | "none";
type RoomTypeLike =
  | "living"
  | "bedroom"
  | "kids"
  | "kitchen"
  | "dining"
  | "bathroom"
  | "office"
  | "hallway"
  | "balcony"
  | "storage"
  | "laundry"
  | "outdoor"
  | "other";

const SWINGS = new Set<string>(["in-left", "in-right", "out-left", "out-right", "sliding", "none"]);
const ROOM_TYPES = new Set<string>([
  "living",
  "bedroom",
  "kids",
  "kitchen",
  "dining",
  "bathroom",
  "office",
  "hallway",
  "balcony",
  "storage",
  "laundry",
  "outdoor",
  "other",
]);

/** Plausible plan scales: 0.5 mm/px (a 1 m room over 2000 px) to 200 mm/px. */
export const MIN_MM_PER_PX = 0.5;
export const MAX_MM_PER_PX = 200;
const MIN_WALL_MM = 100;
const DOOR_HEIGHT_MM = 2100;
const WINDOW_HEIGHT_MM = 1200;
const WINDOW_SILL_MM = 900;

/** Scale from a line the user drew over a known length (e.g. a 900 mm door). */
export function mmPerPxFromLine(
  a: readonly [number, number],
  b: readonly [number, number],
  lengthMm: number,
): number | null {
  const px = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (px < 5 || !(lengthMm > 0)) return null;
  const value = lengthMm / px;
  return value >= MIN_MM_PER_PX && value <= MAX_MM_PER_PX ? value : null;
}

export function isPlausibleScale(mmPerPx: number): boolean {
  return Number.isFinite(mmPerPx) && mmPerPx >= MIN_MM_PER_PX && mmPerPx <= MAX_MM_PER_PX;
}

export function planFromPixels(
  plan: RecognizedPlanLike,
  options: PlanFromPixelsOptions,
): PlanGeometry {
  const { mmPerPx } = options;
  if (!isPlausibleScale(mmPerPx)) throw new RangeError(`Implausible scale: ${mmPerPx} mm/px`);
  const ceiling = options.ceilingHeight ?? 2700;
  const excluded = new Set(options.excludeWallIds ?? []);
  const toMm = (p: readonly [number, number]): PlanPoint => [
    Math.round(p[0] * mmPerPx),
    Math.round(p[1] * mmPerPx),
  ];

  const walls: PlanGeometry["walls"] = [];
  for (const w of plan.walls) {
    if (excluded.has(w.id)) continue;
    const a = toMm(w.a);
    const b = toMm(w.b);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < MIN_WALL_MM) continue;
    const thickness = Math.min(600, Math.max(50, Math.round((w.thicknessPx * mmPerPx) / 10) * 10));
    walls.push({ id: w.id, a, b, thickness });
  }
  const byId = new Map(walls.map((w) => [w.id, w]));

  const openings: PlanGeometry["openings"] = [];
  for (const o of plan.openings) {
    const wall = byId.get(o.wallId);
    if (!wall) continue;
    const width = Math.round(o.widthPx * mmPerPx);
    if (width < 300 || width > 6000) continue;
    const offset = placeOpening(wall, o.offsetPx * mmPerPx + width / 2, width, 0);
    if (offset === null) continue;
    const candidate = { offset, width };
    if (openings.some((x) => x.wallId === wall.id && openingsOverlap(x, candidate))) continue;
    if (o.type === "window") {
      const sill = Math.min(WINDOW_SILL_MM, Math.max(0, ceiling - WINDOW_HEIGHT_MM - 100));
      openings.push({
        id: o.id,
        wallId: wall.id,
        type: "window",
        offset,
        width,
        height: Math.min(WINDOW_HEIGHT_MM, ceiling - sill),
        sillHeight: sill,
      });
    } else {
      const swing = o.swing && SWINGS.has(o.swing) ? (o.swing as DoorSwingLike) : "in-left";
      openings.push({
        id: o.id,
        wallId: wall.id,
        type: "door",
        offset,
        width,
        height: Math.min(DOOR_HEIGHT_MM, ceiling),
        swing,
      });
    }
  }

  // Rooms come from the walls (the editor's rule); names and types from the recognised rooms.
  const labelled = plan.rooms.map((r) => ({
    centre: polygonCentroid(r.polygon.map(toMm)),
    type: ROOM_TYPES.has(r.type) ? (r.type as RoomTypeLike) : "other",
    name: r.name ?? undefined,
  }));
  const detected: DetectedRoom[] = detectRooms(walls);
  const rooms: PlanGeometry["rooms"] = detected.map((d, i) => {
    const label = labelled.find((l) => pointInPolygon(l.centre, d.polygon));
    return {
      id: `r${i + 1}`,
      type: label?.type ?? "other",
      ...(label?.name ? { name: label.name.slice(0, 80) } : {}),
      polygon: d.polygon,
    };
  });

  // Ids must be unique across walls, openings and rooms on a floor.
  return { walls: walls.map((w) => ({ ...w })), openings, rooms };
}

/** Room areas (m²) and total, for the "does this look right?" check before accepting. */
export function planSummary(geometry: PlanGeometry): {
  rooms: { id: string; areaMm2: number }[];
  totalAreaMm2: number;
  longestWallMm: number;
} {
  const rooms = geometry.rooms.map((r) => ({ id: r.id, areaMm2: polygonAreaMm2(r.polygon) }));
  return {
    rooms,
    totalAreaMm2: rooms.reduce((s, r) => s + r.areaMm2, 0),
    longestWallMm: Math.max(0, ...geometry.walls.map((w) => wallLength(w))),
  };
}
