"use client";

import { polygonCentroid } from "@homecraft/geometry";
import { type CustomItem, customItem } from "@homecraft/scene-schema";
import { ensureVariants, sizeOf, useCatalog } from "./catalog";
import { placeItem } from "./placement";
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
