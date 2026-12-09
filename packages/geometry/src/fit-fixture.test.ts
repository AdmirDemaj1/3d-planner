import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type FitFloor, type FitItem, checkFit } from "./fit.js";

/**
 * Shared fixture with services/ai (designer/fit.py): both implementations must produce exactly
 * these warnings. The expected values are written once from this (reference) implementation.
 */
const url = new URL("../fixtures/fit.json", import.meta.url);

const pts: [number, number][] = [
  [0, 0],
  [5000, 0],
  [5000, 4000],
  [0, 4000],
];
const floor: FitFloor = {
  ceilingHeight: 2700,
  walls: pts.map((a, i) => ({ id: `w${i + 1}`, a, b: pts[(i + 1) % 4]!, thickness: 100 })),
  openings: [
    {
      id: "d1",
      wallId: "w1",
      type: "door",
      offset: 2000,
      width: 900,
      height: 2100,
      swing: "in-left",
    },
    {
      id: "d2",
      wallId: "w3",
      type: "door",
      offset: 600,
      width: 800,
      height: 2100,
      swing: "out-right",
    },
    {
      id: "win1",
      wallId: "w2",
      type: "window",
      offset: 1200,
      width: 1500,
      height: 1200,
      sillHeight: 900,
    },
  ],
  rooms: [{ polygon: pts }],
};
const item = (
  id: string,
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  extra: Partial<FitItem> = {},
): FitItem => ({
  id,
  pos: [x, extra.pos?.[1] ?? 0, z],
  rotY: 0,
  widthMm: w,
  depthMm: d,
  heightMm: h,
  placement: "floor",
  ...extra,
  ...(extra.pos ? { pos: [x, extra.pos[1], z] as const } : {}),
});
const items: FitItem[] = [
  item("sofa_in_wall", 4600, 2000, 2000, 900, 850, { rotY: 90 }),
  item("table_in_swing", 2450, 400, 1000, 600, 450),
  item("chair_in_walkway", 4000, 3300, 450, 450, 800),
  item("rug", 2500, 2000, 2000, 1400, 10),
  item("coffee_table", 2500, 2000, 1000, 600, 420),
  item("lamp_on_table", 2500, 2000, 300, 300, 500, { placement: "on_surface", pos: [0, 420, 0] }),
  item("wardrobe_too_tall", 600, 2000, 1000, 600, 2800, { rotY: 90 }),
  item("mirror_over_window", 4920, 1900, 800, 40, 800, {
    placement: "wall",
    wallId: "w2",
    rotY: 270,
    pos: [0, 1200, 0],
  }),
  item("outside", 6000, 2000, 500, 500, 500),
  item("rotated_bed", 1500, 1700, 1600, 2000, 950, { rotY: 30 }),
  item("pendant", 2500, 2000, 400, 400, 300, { placement: "ceiling", pos: [0, 2400, 0] }),
  item("fine_chair", 3800, 2600, 450, 450, 800),
];

describe("fit fixture shared with services/ai", () => {
  it("matches the stored expected warnings", () => {
    const actual = checkFit(floor, items).map((w) => ({
      itemId: w.itemId,
      code: w.code,
      otherId: w.otherId ?? null,
    }));
    if (!existsSync(url))
      writeFileSync(url, JSON.stringify({ floor, items, expected: actual }, null, 1) + "\n");
    const fixture = JSON.parse(readFileSync(url, "utf8")) as { expected: unknown };
    expect(actual).toEqual(fixture.expected);
    // Sanity: the cases cover every warning code.
    expect(new Set(actual.map((w) => w.code))).toEqual(
      new Set([
        "wall_collision",
        "blocks_door",
        "blocks_walkway",
        "too_tall",
        "covers_window",
        "outside_room",
        "item_collision",
      ]),
    );
  });
});
