import { itemFootprint } from "@homecraft/geometry";
import type { Scene } from "@homecraft/scene-schema";

export interface PlanPreview {
  viewBox: [number, number, number, number];
  rooms: string[];
  walls: { a: [number, number]; b: [number, number]; thickness: number }[];
  items: string[];
}

/**
 * A top view of a scene's first floor (mm coordinates) as SVG point lists: room polygons, wall
 * lines and item footprints at their true size. Items without a known size are left out.
 */
export function planPreview(
  scene: Scene,
  sizes: (variantId: string) => { widthMm: number; depthMm: number } | undefined,
  pad = 400,
): PlanPreview | null {
  const floor = scene.floors[0];
  if (!floor || floor.walls.length === 0) return null;
  const xs = floor.walls.flatMap((w) => [w.a[0], w.b[0]]);
  const zs = floor.walls.flatMap((w) => [w.a[1], w.b[1]]);
  const x0 = Math.min(...xs) - pad;
  const z0 = Math.min(...zs) - pad;
  const pts = (p: readonly (readonly [number, number])[]) =>
    p.map(([x, z]) => `${Math.round(x)},${Math.round(z)}`).join(" ");
  return {
    viewBox: [x0, z0, Math.max(...xs) - x0 + pad, Math.max(...zs) - z0 + pad],
    rooms: floor.rooms.map((r) => pts(r.polygon)),
    walls: floor.walls.map((w) => ({ a: w.a, b: w.b, thickness: w.thickness })),
    items: floor.items.flatMap((i) => {
      const s = i.custom ?? (i.variantId ? sizes(i.variantId) : undefined);
      if (!s) return [];
      return [
        pts(itemFootprint({ pos: i.pos, rotY: i.rotY, widthMm: s.widthMm, depthMm: s.depthMm })),
      ];
    }),
  };
}
