import { describe, expect, it } from "vitest";
import { isPlausibleScale, mmPerPxFromLine, planFromPixels, planSummary } from "./recognition.js";

// A recognised 4.20 × 3.60 m room at 10 mm/px with a partition, a door and a window.
const plan = {
  walls: [
    { id: "w1", a: [0, 0] as const, b: [420, 0] as const, thicknessPx: 15 },
    { id: "w2", a: [420, 0] as const, b: [420, 360] as const, thicknessPx: 15 },
    { id: "w3", a: [0, 360] as const, b: [420, 360] as const, thicknessPx: 15 },
    { id: "w4", a: [0, 0] as const, b: [0, 360] as const, thicknessPx: 15 },
    { id: "w5", a: [200, 0] as const, b: [200, 360] as const, thicknessPx: 10 },
    { id: "w6", a: [50, 50] as const, b: [55, 50] as const, thicknessPx: 10 }, // 5 cm: noise
  ],
  openings: [
    {
      id: "o1",
      wallId: "w5",
      type: "door" as const,
      offsetPx: 100,
      widthPx: 90,
      swing: "in-right",
    },
    { id: "o2", wallId: "w1", type: "window" as const, offsetPx: 250, widthPx: 120 },
    { id: "o3", wallId: "w1", type: "window" as const, offsetPx: 300, widthPx: 100 }, // overlaps o2
    { id: "o4", wallId: "w3", type: "door" as const, offsetPx: 10, widthPx: 90, swing: "weird" },
  ],
  rooms: [
    {
      id: "r1",
      polygon: [
        [0, 0],
        [200, 0],
        [200, 360],
        [0, 360],
      ] as const,
      type: "bedroom",
      name: "Bedroom 1",
    },
    {
      id: "r2",
      polygon: [
        [200, 0],
        [420, 0],
        [420, 360],
        [200, 360],
      ] as const,
      type: "spaceship",
    },
  ],
};

describe("planFromPixels", () => {
  it("scales walls to integer mm, drops noise, and keeps ids", () => {
    const g = planFromPixels(plan, { mmPerPx: 10 });
    expect(g.walls.map((w) => w.id)).toEqual(["w1", "w2", "w3", "w4", "w5"]);
    expect(g.walls[0]).toEqual({ id: "w1", a: [0, 0], b: [4200, 0], thickness: 150 });
    expect(g.walls[4]!.thickness).toBe(100);
  });

  it("places openings inside their walls and drops overlaps", () => {
    const g = planFromPixels(plan, { mmPerPx: 10, ceilingHeight: 2400 });
    expect(g.openings.map((o) => o.id)).toEqual(["o1", "o2", "o4"]);
    expect(g.openings[0]).toMatchObject({
      type: "door",
      offset: 1000,
      width: 900,
      height: 2100,
      swing: "in-right",
    });
    expect(g.openings[1]).toMatchObject({
      type: "window",
      offset: 2500,
      width: 1200,
      sillHeight: 900,
      height: 1200,
    });
    // Unknown swing falls back to a valid one.
    expect(g.openings[2]!.swing).toBe("in-left");
  });

  it("detects rooms from the walls and takes names and types from the recognised rooms", () => {
    const g = planFromPixels(plan, { mmPerPx: 10 });
    expect(g.rooms).toHaveLength(2);
    const bedroom = g.rooms.find((r) => r.type === "bedroom");
    expect(bedroom?.name).toBe("Bedroom 1");
    expect(g.rooms.find((r) => r !== bedroom)?.type).toBe("other");
    const summary = planSummary(g);
    expect(summary.totalAreaMm2).toBe(4200 * 3600);
    expect(summary.longestWallMm).toBe(4200);
  });

  it("leaves out walls the user removed (and their openings)", () => {
    const g = planFromPixels(plan, { mmPerPx: 10, excludeWallIds: ["w5"] });
    expect(g.walls.some((w) => w.id === "w5")).toBe(false);
    expect(g.openings.some((o) => o.wallId === "w5")).toBe(false);
    expect(g.rooms).toHaveLength(1);
  });

  it("refuses implausible scales", () => {
    expect(() => planFromPixels(plan, { mmPerPx: 0 })).toThrow(RangeError);
    expect(() => planFromPixels(plan, { mmPerPx: Number.NaN })).toThrow(RangeError);
    expect(isPlausibleScale(10)).toBe(true);
  });
});

describe("mmPerPxFromLine", () => {
  it("computes the scale from a line drawn over a known length", () => {
    expect(mmPerPxFromLine([10, 10], [100, 10], 900)).toBe(10);
    expect(mmPerPxFromLine([0, 0], [30, 40], 500)).toBe(10);
    expect(mmPerPxFromLine([0, 0], [2, 0], 900)).toBeNull(); // too short to be reliable
    expect(mmPerPxFromLine([0, 0], [100, 0], 0)).toBeNull();
  });
});
