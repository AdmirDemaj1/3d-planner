"use client";

import { type FitItem, checkFit, pointInPolygon, polygonCentroid } from "@homecraft/geometry";
import { type CustomItem, customItem } from "@homecraft/scene-schema";
import { ensureVariants, sizeOf, useCatalog } from "./catalog";
import { fitItems, placeItem } from "./placement";
import { planner, usePlanner } from "./store";

/** Where "Add" puts an item when it is not dropped: the selected room, else the plan's centre. */
export function defaultDropPoint(): [number, number] {
  const { scene, selection } = usePlanner.getState();
  const floor = scene.floors[0]!;
  const room =
    (selection?.kind === "room" && floor.rooms.find((r) => r.id === selection.id)) ||
    floor.rooms[0];
  if (room) return polygonCentroid(room.polygon);
  if (floor.walls.length === 0) return [2000, 1500];
  const xs = floor.walls.flatMap((w) => [w.a[0], w.b[0]]);
  const zs = floor.walls.flatMap((w) => [w.a[1], w.b[1]]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
}

/** Places a catalog variant at a plan point following its placement rule, then selects it. */
export async function addVariantAt(
  variantId: string,
  point?: readonly [number, number],
): Promise<boolean> {
  await ensureVariants([variantId]);
  const variants = useCatalog.getState().variants;
  const size = sizeOf(variants)({ variantId });
  if (!size) return false;
  const floor = usePlanner.getState().scene.floors[0]!;
  const placed = placeItem(size, point ?? defaultDropPoint(), floor, sizeOf(variants));
  const changed = planner.dispatch({
    type: "addItem",
    variantId,
    pos: placed.pos,
    rotY: placed.rotY,
    wallId: placed.wallId,
  });
  if (changed) {
    const items = usePlanner.getState().scene.floors[0]!.items;
    planner.select({ kind: "item", id: items[items.length - 1]!.id });
  }
  return changed;
}

/** Places one of the shopper's own items (true size, never sold), then selects it. */
export function addCustomAt(custom: CustomItem, point?: readonly [number, number]): boolean {
  const variants = useCatalog.getState().variants;
  const size = sizeOf(variants)({ custom });
  if (!size) return false;
  const floor = usePlanner.getState().scene.floors[0]!;
  const placed = placeItem(size, point ?? defaultDropPoint(), floor, sizeOf(variants));
  const changed = planner.dispatch({
    type: "addItem",
    custom,
    pos: placed.pos,
    rotY: placed.rotY,
    wallId: placed.wallId,
  });
  if (changed) {
    const items = usePlanner.getState().scene.floors[0]!.items;
    planner.select({ kind: "item", id: items[items.length - 1]!.id });
  }
  return changed;
}

/**
 * Adds a variant at the free spot nearest the room's centre where it passes the fit rules
 * (recommendations: "complete the look"). Falls back to the centre, which then shows a warning.
 */
export async function addVariantFitting(
  variantId: string,
  polygon: readonly [number, number][],
): Promise<boolean> {
  await ensureVariants([variantId]);
  const sizes = sizeOf(useCatalog.getState().variants);
  const size = sizes({ variantId });
  if (!size) return false;
  const floor = usePlanner.getState().scene.floors[0]!;
  const centre = polygonCentroid(polygon);
  const xs = polygon.map((p) => p[0]);
  const zs = polygon.map((p) => p[1]);
  const step = 150;
  const points: [number, number][] = [];
  for (let x = Math.min(...xs) + step; x < Math.max(...xs); x += step)
    for (let z = Math.min(...zs) + step; z < Math.max(...zs); z += step)
      if (pointInPolygon([x, z], polygon)) points.push([x, z]);
  points.sort(
    (a, b) =>
      Math.hypot(a[0] - centre[0], a[1] - centre[1]) -
      Math.hypot(b[0] - centre[0], b[1] - centre[1]),
  );
  const existing = fitItems(floor.items, sizes);
  for (const point of points.slice(0, 800)) {
    for (const rot of [0, 90, 180, 270]) {
      const placed = placeItem(size, point, floor, sizes, { currentRotY: rot });
      const candidate: FitItem = {
        id: "__candidate",
        pos: placed.pos,
        rotY: placed.rotY,
        widthMm: size.widthMm,
        depthMm: size.depthMm,
        heightMm: size.heightMm,
        placement: size.placement,
        wallId: placed.wallId ?? null,
      };
      if (!pointInPolygon([placed.pos[0], placed.pos[2]], polygon)) continue;
      if (checkFit(floor, [...existing, candidate]).some((w) => w.itemId === candidate.id))
        continue;
      const changed = planner.dispatch({
        type: "addItem",
        variantId,
        pos: placed.pos,
        rotY: placed.rotY,
        wallId: placed.wallId,
      });
      if (changed) {
        const items = usePlanner.getState().scene.floors[0]!.items;
        planner.select({ kind: "item", id: items[items.length - 1]!.id });
      }
      return changed;
    }
  }
  return addVariantAt(variantId, centre);
}

/** MIME type used when dragging a product from the panel onto a view. */
export const VARIANT_MIME = "application/x-homecraft-variant";

/** MIME type used when dragging one of the shopper's own items (JSON CustomItem). */
export const OWN_ITEM_MIME = "application/x-homecraft-own-item";

/** Reads a dragged own item; anything malformed is ignored (drag data is untrusted). */
export function parseOwnItem(raw: string): CustomItem | null {
  if (!raw) return null;
  try {
    const parsed = customItem.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
