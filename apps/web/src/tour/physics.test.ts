import RAPIER from "@dimforge/rapier3d-compat";
import type { Floor, PlacedItem } from "@homecraft/scene-schema";
import { beforeAll, describe, expect, it } from "vitest";
import type { VariantSize } from "../planner/placement";
import { AVATAR_RADIUS_M, TourWorld, tourColliders } from "./physics";

/** A box the shopper owns (exact size), standing on the floor unless `y` is given. */
function box(
  id: string,
  x: number,
  z: number,
  size: [number, number, number],
  y = 0,
  rotY = 0,
): PlacedItem {
  return {
    id,
    custom: { name: id, widthMm: size[0], depthMm: size[1], heightMm: size[2], placement: "floor" },
    pos: [x, y, z],
    rotY,
  } as PlacedItem;
}

const sizes = (i: PlacedItem): VariantSize | undefined =>
  i.custom
    ? {
        widthMm: i.custom.widthMm,
        depthMm: i.custom.depthMm,
        heightMm: i.custom.heightMm,
        placement: "floor",
      }
    : undefined;

/** A 6 × 6 m room; the wall along z = 0 may carry one opening centred at x = 3 m. */
function room(items: PlacedItem[], opening?: { type: "door" | "window"; sill?: number }): Floor {
  const pts: [number, number][] = [
    [0, 0],
    [6000, 0],
    [6000, 6000],
    [0, 6000],
  ];
  return {
    id: "f1",
    ceilingHeight: 2700,
    walls: pts.map((a, i) => ({ id: `w${i + 1}`, a, b: pts[(i + 1) % 4]!, thickness: 150 })),
    openings: opening
      ? [
          {
            id: "o1",
            wallId: "w1",
            type: opening.type,
            offset: 2550,
            width: 900,
            height: opening.type === "door" ? 2100 : 1200,
            ...(opening.type === "window" ? { sillHeight: opening.sill ?? 900 } : {}),
            ...(opening.type === "door" ? { swing: "in-left" as const } : {}),
          },
        ]
      : [],
    rooms: [{ id: "r1", type: "living", polygon: pts }],
    items,
  } as Floor;
}

/** Walks straight ahead (towards −Z) for `seconds` at 60 Hz; returns the final feet position. */
function walk(world: TourWorld, seconds: number, input = { forward: 1, right: 0 }) {
  for (let i = 0; i < seconds * 60; i++) world.step(input, 1 / 60);
  return world.position();
}

/** Two 1 m boxes with a gap of `gapMm` between them, centred on x = 3 m at z = 3 m. */
function gap(gapMm: number): PlacedItem[] {
  return [
    box("left", 3000 - gapMm / 2 - 500, 3000, [1000, 1000, 900]),
    box("right", 3000 + gapMm / 2 + 500, 3000, [1000, 1000, 900]),
  ];
}

beforeAll(async () => {
  await RAPIER.init();
});

describe("virtual tour physics", () => {
  it("passes a 70 cm gap between furniture", () => {
    const w = new TourWorld(RAPIER, tourColliders(room(gap(700)), sizes), [3, 4.6]);
    const [, y, z] = walk(w, 3);
    expect(z).toBeLessThan(2.2); // through: the boxes end at z = 2.5 m
    expect(y).toBeCloseTo(0, 1);
    w.dispose();
  });

  it("also finds the 70 cm gap when approaching slightly off-centre (slides along a corner)", () => {
    const w = new TourWorld(RAPIER, tourColliders(room(gap(700)), sizes), [3.08, 4.6]);
    expect(walk(w, 4)[2]).toBeLessThan(2.2);
    w.dispose();
  });

  it("is blocked by a 40 cm gap", () => {
    const w = new TourWorld(RAPIER, tourColliders(room(gap(400)), sizes), [3, 4.6]);
    const [, , z] = walk(w, 4);
    // Stopped at the entrance: the body may nestle between the two corners (40 cm < 50 cm) but
    // never gets into the 1 m deep gap.
    expect(z).toBeGreaterThan(3.5 + Math.sqrt(AVATAR_RADIUS_M ** 2 - 0.2 ** 2) - 0.02);
    w.dispose();
  });

  it("cannot pass through walls, and slides along them", () => {
    const w = new TourWorld(RAPIER, tourColliders(room([]), sizes), [3, 1]);
    const [, , z] = walk(w, 3);
    // The wall's inner face is at z = 0.075 m; the person's edge stops there.
    expect(z).toBeGreaterThan(0.075 + AVATAR_RADIUS_M - 0.02);
    // Walking diagonally into the wall still moves sideways.
    const [x] = walk(w, 1, { forward: 1, right: 1 });
    expect(x).toBeGreaterThan(3.5);
    w.dispose();
  });

  it("walks through a doorway but not through a window", () => {
    const door = new TourWorld(RAPIER, tourColliders(room([], { type: "door" }), sizes), [3, 1]);
    expect(walk(door, 3)[2]).toBeLessThan(-0.5);
    door.dispose();
    const win = new TourWorld(RAPIER, tourColliders(room([], { type: "window" }), sizes), [3, 1]);
    expect(walk(win, 3)[2]).toBeGreaterThan(0.2);
    win.dispose();
  });

  it("walks over a rug and under a pendant, but not through a rotated sofa", () => {
    const colliders = tourColliders(
      room([
        box("rug", 3000, 3000, [2000, 1400, 10]),
        box("pendant", 3000, 2000, [500, 500, 300], 2200),
      ]),
      sizes,
    );
    expect(colliders.map((c) => c.id)).not.toContain("rug");
    expect(colliders.map((c) => c.id)).not.toContain("pendant");
    const w = new TourWorld(RAPIER, colliders, [3, 4.6]);
    expect(walk(w, 3)[2]).toBeLessThan(1.5);
    w.dispose();

    const sofa = new TourWorld(
      RAPIER,
      tourColliders(room([box("sofa", 3000, 3000, [900, 2200, 800], 0, 90)]), sizes),
      [3, 4.6],
    );
    expect(walk(sofa, 3)[2]).toBeGreaterThan(3.45 + AVATAR_RADIUS_M - 0.05);
    sofa.dispose();
  });

  it("teleports to the nearest free spot (never inside furniture)", () => {
    const w = new TourWorld(
      RAPIER,
      tourColliders(room([box("table", 3000, 3000, [1200, 800, 750])]), sizes),
      [1, 1],
    );
    expect(w.isFree(3, 3)).toBe(false);
    const at = w.teleport(3, 3)!;
    expect(w.isFree(at[0], at[2])).toBe(true);
    expect(Math.hypot(at[0] - 3, at[2] - 3)).toBeLessThan(1);
    w.dispose();
  });

  it("measures the clear distance behind the person (third-person camera)", () => {
    const w = new TourWorld(RAPIER, tourColliders(room([]), sizes), [3, 1]);
    // From head height towards the z = 0 wall: its face is at 0.075 m.
    expect(w.clearance([3, 1.6, 1], [0, 0, -1], 5)).toBeCloseTo(1 - 0.075, 2);
    expect(w.clearance([3, 1.6, 3], [0, 0, 1], 1)).toBe(1);
    w.dispose();
  });

  it("turning changes the walking direction (yaw)", () => {
    const w = new TourWorld(RAPIER, tourColliders(room([]), sizes), [3, 3]);
    w.yaw = Math.PI / 2; // facing −X
    const [x, , z] = walk(w, 1);
    expect(x).toBeLessThan(3 - 1.2);
    expect(z).toBeCloseTo(3, 1);
    expect(w.speed).toBeCloseTo(1.4, 1);
    w.dispose();
  });
});
