import { mmToM, wallLength } from "@homecraft/geometry";
import type { Floor } from "@homecraft/scene-schema";
import { wallColour } from "./materials";

type Vec3 = [number, number, number];

/** Wall pieces: a wall is split into boxes around its openings (no CSG needed). */
export interface WallPiece {
  key: string;
  /** centre in metres */
  centre: Vec3;
  size: Vec3; // length, height, thickness (m)
  rotY: number;
  colour: string;
  wallId: string;
  /** bottom and top in mm (for the cutaway) */
  y0: number;
  y1: number;
}

export function wallPieces(floor: Floor): WallPiece[] {
  const pieces: WallPiece[] = [];
  for (const w of floor.walls) {
    const len = wallLength(w);
    const height = w.height ?? floor.ceilingHeight;
    const dir = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
    const angle = -Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]);
    const colour = wallColour(w.material);
    const add = (from: number, to: number, y0: number, y1: number, k: string) => {
      if (to - from < 1 || y1 - y0 < 1) return;
      const mid = (from + to) / 2;
      pieces.push({
        key: `${w.id}-${k}`,
        centre: [
          mmToM(w.a[0] + dir[0]! * mid),
          mmToM((y0 + y1) / 2),
          mmToM(w.a[1] + dir[1]! * mid),
        ],
        size: [mmToM(to - from), mmToM(y1 - y0), mmToM(w.thickness)],
        rotY: angle,
        colour,
        wallId: w.id,
        y0,
        y1,
      });
    };
    const openings = floor.openings
      .filter((o) => o.wallId === w.id)
      .sort((a, b) => a.offset - b.offset);
    let cursor = 0;
    openings.forEach((o, i) => {
      add(cursor, o.offset, 0, height, `s${i}`);
      const sill = o.type === "window" ? (o.sillHeight ?? 0) : 0;
      add(o.offset, o.offset + o.width, 0, sill, `b${i}`); // below a window
      add(o.offset, o.offset + o.width, sill + o.height, height, `t${i}`); // lintel
      cursor = o.offset + o.width;
    });
    add(cursor, len, 0, height, "end");
  }
  return pieces;
}
