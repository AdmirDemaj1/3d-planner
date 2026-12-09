import { checkFit, itemFootprint } from "@homecraft/geometry";
import type { Scene } from "@homecraft/scene-schema";
import { scene as sceneSchema } from "@homecraft/scene-schema";
import { describe, expect, it } from "vitest";
import { applyCommand } from "./commands";
import { createHistory } from "./history";
import { type ItemRef, type VariantSize, fitItems, placeItem } from "./placement";

const RECT: [number, number][] = [
  [0, 0],
  [5000, 0],
  [5000, 4000],
  [0, 4000],
];
const room: Scene = applyCommand(
  {
    schemaVersion: 1,
    units: "mm",
    floors: [{ id: "f1", ceilingHeight: 2700, walls: [], openings: [], rooms: [], items: [] }],
  },
  { type: "addWalls", points: RECT, closed: true, thickness: 100 },
);
const floor = (s: Scene) => s.floors[0]!;

const SIZES: Record<string, VariantSize> = {
  sofa: { widthMm: 2000, depthMm: 900, heightMm: 850, placement: "floor" },
  table: { widthMm: 1000, depthMm: 600, heightMm: 450, placement: "floor" },
  lamp: { widthMm: 300, depthMm: 300, heightMm: 500, placement: "on_surface" },
  mirror: { widthMm: 800, depthMm: 40, heightMm: 1000, placement: "wall" },
  pendant: { widthMm: 400, depthMm: 400, heightMm: 600, placement: "ceiling" },
};
const sizes = (i: { variantId?: string | undefined }) =>
  i.variantId ? SIZES[i.variantId] : undefined;

describe("placement rules", () => {
  it("floor items sit on the floor; near a wall they snap flush, back to the wall", () => {
    const free = placeItem(SIZES.sofa!, [2500, 2000], floor(room), sizes);
    expect(free).toEqual({ pos: [2500, 0, 2000], rotY: 0, wallId: null });
    // Dropped 100 mm from the top wall's face: back flush against it (50 + 450 = 500), facing into the room.
    const snapped = placeItem(SIZES.sofa!, [2500, 600], floor(room), sizes);
    expect(snapped.pos).toEqual([2500, 0, 500]);
    expect(snapped.rotY).toBe(0);
    const left = placeItem(SIZES.sofa!, [600, 2000], floor(room), sizes);
    expect(left.pos[0]).toBeCloseTo(500);
    expect(left.rotY).toBeCloseTo(90);
  });

  it("floor items snap edge-to-edge with neighbours within 6 cm", () => {
    const s = applyCommand(room, {
      type: "addItem",
      variantId: "table",
      pos: [2500, 0, 2000],
      rotY: 0,
    });
    // Table spans x 2000–3000; a sofa dropped so its edge is 40 mm away snaps to touch.
    const placed = placeItem(SIZES.sofa!, [4040, 2000], floor(s), sizes);
    expect(placed.pos[0]).toBe(4000);
  });

  it("wall items hang on the nearest wall facing the room; ceiling items hang from the ceiling", () => {
    const mirror = placeItem(SIZES.mirror!, [2500, 300], floor(room), sizes);
    expect(mirror).toMatchObject({ pos: [2500, 1200, 70], rotY: 0, wallId: expect.any(String) });
    const pendant = placeItem(SIZES.pendant!, [2500, 2000], floor(room), sizes);
    expect(pendant.pos).toEqual([2500, 2100, 2000]);
  });

  it("on-surface items sit on top of the item underneath", () => {
    const s = applyCommand(room, {
      type: "addItem",
      variantId: "table",
      pos: [2500, 0, 2000],
      rotY: 0,
    });
    expect(placeItem(SIZES.lamp!, [2600, 2100], floor(s), sizes).pos).toEqual([2600, 450, 2100]);
    expect(placeItem(SIZES.lamp!, [800, 3000], floor(s), sizes).pos[1]).toBe(0);
  });
});

describe("furnishing commands", () => {
  it("adds, moves, rotates and deletes items; the scene stays valid", () => {
    let s = applyCommand(room, {
      type: "addItem",
      variantId: "sofa",
      pos: [2500, 0, 2000.4],
      rotY: 370,
    });
    const item = floor(s).items[0]!;
    expect(item).toMatchObject({ id: "i1", pos: [2500, 0, 2000], rotY: 10 });
    s = applyCommand(s, { type: "moveItem", id: item.id, pos: [2600, 0, 2100] });
    s = applyCommand(s, { type: "rotateItem", id: item.id, rotY: -15 });
    expect(floor(s).items[0]).toMatchObject({ pos: [2600, 0, 2100], rotY: 345 });
    expect(sceneSchema.safeParse(s).success).toBe(true);
    s = applyCommand(s, { type: "deleteItem", id: item.id });
    expect(floor(s).items).toHaveLength(0);
  });

  it("locked items cannot be moved, rotated or deleted until unlocked", () => {
    let s = applyCommand(room, {
      type: "addItem",
      variantId: "sofa",
      pos: [2500, 0, 2000],
      rotY: 0,
    });
    s = applyCommand(s, { type: "setItemLocked", id: "i1", locked: true });
    expect(applyCommand(s, { type: "moveItem", id: "i1", pos: [0, 0, 0] })).toBe(s);
    expect(applyCommand(s, { type: "deleteItem", id: "i1" })).toBe(s);
    s = applyCommand(s, { type: "setItemLocked", id: "i1", locked: false });
    expect(floor(applyCommand(s, { type: "deleteItem", id: "i1" })).items).toHaveLength(0);
  });

  it("swaps the variant in place and sets floor and wall finishes; all undoable", () => {
    const h = createHistory(
      applyCommand(room, { type: "addItem", variantId: "sofa", pos: [2500, 0, 2000], rotY: 0 }),
    );
    const start = h.state().scene;
    h.dispatch({ type: "swapVariant", id: "i1", variantId: "sofa-grey" });
    expect(floor(h.state().scene).items[0]).toMatchObject({
      variantId: "sofa-grey",
      pos: [2500, 0, 2000],
    });
    h.dispatch({ type: "setRoomFloor", id: floor(start).rooms[0]!.id, material: "walnut" });
    h.dispatch({
      type: "setWallMaterial",
      ids: floor(start).walls.map((w) => w.id),
      material: "sage",
    });
    expect(floor(h.state().scene).walls.every((w) => w.material === "sage")).toBe(true);
    expect(sceneSchema.safeParse(h.state().scene).success).toBe(true);
    h.undo();
    h.undo();
    h.undo();
    expect(h.state().scene).toEqual(start);
  });

  it("fit checks see placed items with their catalog sizes", () => {
    let s = applyCommand(room, {
      type: "addItem",
      variantId: "sofa",
      pos: [2500, 0, 2000],
      rotY: 0,
    });
    s = applyCommand(s, { type: "addItem", variantId: "table", pos: [2500, 0, 2300], rotY: 0 });
    const warnings = checkFit(floor(s), fitItems(floor(s).items, sizes));
    expect(warnings.map((w) => w.code)).toEqual(["item_collision", "item_collision"]);
    expect(
      itemFootprint({ pos: [2500, 0, 2000], rotY: 0, widthMm: 2000, depthMm: 900 })[1],
    ).toEqual([3500, 1550]);
  });
});

describe("own items", () => {
  const bed = {
    name: "Our bed",
    widthMm: 1600,
    depthMm: 2000,
    heightMm: 450,
    placement: "floor" as const,
  };
  const ownSizes = (i: ItemRef): VariantSize | undefined =>
    i.custom
      ? {
          widthMm: i.custom.widthMm,
          depthMm: i.custom.depthMm,
          heightMm: i.custom.heightMm,
          placement: "floor" as const,
        }
      : i.variantId
        ? SIZES[i.variantId]
        : undefined;

  it("are placed with their own size, collide with products, and cannot be swapped", () => {
    let s = applyCommand(room, { type: "addItem", custom: bed, pos: [2500, 0, 2000], rotY: 0 });
    expect(floor(s).items[0]).toMatchObject({ custom: bed, pos: [2500, 0, 2000] });
    expect(floor(s).items[0]!.variantId).toBeUndefined();
    expect(sceneSchema.safeParse(s).success).toBe(true);
    s = applyCommand(s, { type: "addItem", variantId: "table", pos: [2500, 0, 2500], rotY: 0 });
    const warnings = checkFit(floor(s), fitItems(floor(s).items, ownSizes));
    expect(warnings.filter((w) => w.code === "item_collision")).toHaveLength(2);
    expect(applyCommand(s, { type: "swapVariant", id: "i1", variantId: "sofa" })).toBe(s);
  });

  it("an add command needs exactly one of a product or an own item", () => {
    expect(applyCommand(room, { type: "addItem", pos: [0, 0, 0], rotY: 0 })).toBe(room);
    expect(
      applyCommand(room, {
        type: "addItem",
        variantId: "sofa",
        custom: bed,
        pos: [0, 0, 0],
        rotY: 0,
      }),
    ).toBe(room);
  });
});
