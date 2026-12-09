/**
 * Room from photos (Sprint 9): TypeScript mirror of services/vision room_geometry.py, checked
 * against the same fixture (fixtures/photo-room.json).
 *
 * Conventions
 * - Image pixels: u right, v down. Camera: focal length f (px), principal point (cx, cy).
 * - Camera frame: x right, y down, z forward. World: Y up; X and Z along the walls.
 * - `rWc` is the world-from-camera rotation (row-major). The camera is at (0, 1, 0): lengths in
 *   one photo are in units of that photo's camera height.
 *
 * Photos are taken turning clockwise, one per wall, so photo k shows wall k: walls 0 and 2 give
 * the room's width, walls 1 and 3 its depth. Floor corners are tapped left to right; a ceiling
 * corner tapped above a floor corner gives the ceiling height and puts all photos in one unit.
 * One real measurement (a wall length or the ceiling height) sets the scale.
 */

export interface PhotoCamera {
  f: number;
  cx: number;
  cy: number;
  rWc: readonly (readonly number[])[];
}

export interface PhotoTaps {
  camera: PhotoCamera;
  floor: readonly (readonly [number, number])[];
  wall: number;
  ceiling?: { corner: number; point: readonly [number, number] } | null;
  /** How well the photo's lines fit its camera (0–1). */
  confidence?: number;
}

export type RoomMeasurement =
  { kind: "wall_length"; mm: number; wall: number } | { kind: "ceiling_height"; mm: number };

export interface PhotoRoomEstimate {
  /** Length of walls 0 and 2. */
  widthMm: number;
  /** Length of walls 1 and 3. */
  depthMm: number;
  ceilingMm: number | null;
  confidence: number;
  warnings: string[];
}

export class PhotoRoomError extends Error {
  constructor(
    readonly code: "CORNER_ABOVE_HORIZON" | "CEILING_NOT_MARKED" | "WALLS_MISSING",
    message: string,
  ) {
    super(message);
  }
}

const CONFIDENCE_MARGIN = 0.12;
const LOW_CONFIDENCE = 0.85;

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function photoRay(cam: PhotoCamera, u: number, v: number): [number, number, number] {
  const d = [(u - cam.cx) / cam.f, (v - cam.cy) / cam.f, 1];
  const r = cam.rWc;
  return [0, 1, 2].map((i) => r[i]![0]! * d[0]! + r[i]![1]! * d[1]! + r[i]![2]! * d[2]!) as [
    number,
    number,
    number,
  ];
}

/** Where the pixel's ray meets the floor (camera height = 1); null above the horizon. */
export function photoFloorPoint(cam: PhotoCamera, u: number, v: number): [number, number] | null {
  const [dx, dy, dz] = photoRay(cam, u, v);
  if (dy >= -1e-6) return null;
  const t = 1 / -dy;
  return [t * dx, t * dz];
}

/** Height of the point on the vertical through the floor `corner` seen at pixel (u, v). */
export function photoCeilingHeight(
  cam: PhotoCamera,
  corner: readonly [number, number],
  u: number,
  v: number,
): number | null {
  const [dx, dy, dz] = photoRay(cam, u, v);
  const hh = dx * dx + dz * dz;
  if (hh < 1e-12) return null;
  const t = (corner[0] * dx + corner[1] * dz) / hh;
  if (t <= 0) return null;
  const h = 1 + t * dy;
  return h > 1 ? h : null;
}

/** Projects a floor point (camera-height units) back into the photo, for drawing the result. */
export function photoProject(
  cam: PhotoCamera,
  p: readonly [number, number, number],
): [number, number] | null {
  const r = cam.rWc;
  const d = [p[0], p[1] - 1, p[2]];
  // camera = R^T · world
  const c = [0, 1, 2].map((j) => r[0]![j]! * d[0]! + r[1]![j]! * d[1]! + r[2]![j]! * d[2]!);
  if (c[2]! <= 1e-6) return null;
  return [(cam.f * c[0]!) / c[2]! + cam.cx, (cam.f * c[1]!) / c[2]! + cam.cy];
}

export function reconstructPhotoRoom(
  photos: readonly PhotoTaps[],
  measurement: RoomMeasurement,
): PhotoRoomEstimate {
  const warnings: string[] = [];
  const measured: { wall: number; length: number; photo: number }[] = [];
  const heights = new Map<number, number>();
  photos.forEach((p, n) => {
    const pts = p.floor.map(([u, v]) => photoFloorPoint(p.camera, u, v));
    if (pts.some((q) => q === null)) {
      throw new PhotoRoomError("CORNER_ABOVE_HORIZON", "A floor corner is above the horizon.");
    }
    const ok = pts as [number, number][];
    for (let j = 0; j + 1 < ok.length; j++) {
      const [x0, z0] = ok[j]!;
      const [x1, z1] = ok[j + 1]!;
      measured.push({
        wall: (p.wall + j) % 4,
        length: Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0)),
        photo: n,
      });
    }
    if (p.ceiling && p.ceiling.corner >= 0 && p.ceiling.corner < ok.length) {
      const h = photoCeilingHeight(p.camera, ok[p.ceiling.corner]!, ...p.ceiling.point);
      if (h) heights.set(n, h);
    }
  });

  if (measurement.kind === "ceiling_height" && heights.size === 0) {
    throw new PhotoRoomError(
      "CEILING_NOT_MARKED",
      "Tap a ceiling corner to use the ceiling height.",
    );
  }
  if (heights.size === 0) warnings.push("assumed_equal_camera_height");
  const defaultCam = heights.size ? median([...heights.values()].map((h) => 1 / h)) : 1;
  const byParity: [number[], number[]] = [[], []];
  for (const parity of [0, 1] as const) {
    const group = measured.filter((m) => m.wall % 2 === parity);
    if (!group.length) continue;
    const best = Math.max(...group.map((m) => photos[m.photo]!.confidence ?? 1));
    for (const m of group) {
      if ((photos[m.photo]!.confidence ?? 1) < best - CONFIDENCE_MARGIN) {
        if (!warnings.includes("photo_ignored")) warnings.push("photo_ignored");
        continue;
      }
      const camH = heights.has(m.photo) ? 1 / heights.get(m.photo)! : defaultCam;
      byParity[parity].push(m.length * camH);
    }
  }
  if (photos.some((p) => (p.confidence ?? 1) < LOW_CONFIDENCE))
    warnings.push("low_confidence_photo");
  if (!byParity[0].length || !byParity[1].length) {
    throw new PhotoRoomError(
      "WALLS_MISSING",
      "Mark the floor corners of at least one long and one short wall.",
    );
  }
  const widthU = median(byParity[0]);
  const depthU = median(byParity[1]);
  const scale =
    measurement.kind === "wall_length"
      ? measurement.mm / (measurement.wall % 2 === 0 ? widthU : depthU)
      : measurement.mm;
  const spread = byParity.flatMap((g) => g.map((x) => Math.abs(x - median(g)) / median(g)));
  const worst = Math.max(...spread);
  if (worst > 0.05) warnings.push("walls_disagree");
  return {
    widthMm: Math.round(widthU * scale),
    depthMm: Math.round(depthU * scale),
    ceilingMm: heights.size ? Math.round(scale) : null,
    confidence: Math.round(Math.max(0, Math.min(1, 1 - 5 * worst)) * 100) / 100,
    warnings,
  };
}
