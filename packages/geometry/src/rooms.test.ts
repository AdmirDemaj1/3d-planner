import { describe, expect, it } from "vitest";
import { formatAreaM2 } from "./units.js";
import {
  type Segment,
  detectRooms,
  pointInPolygon,
  polygonCentroid,
  splitSegments,
  syncRooms,
} from "./rooms.js";

/** Walls along a closed polyline. */
function loop(points: [number, number][]): Segment[] {
  return points.map((a, i) => ({ a, b: points[(i + 1) % points.length]! }));
}

describe("detectRooms", () => {
  it("Sprint 6 acceptance: a 4.20 × 3.60 m room is 15.12 m²", () => {
    const rooms = detectRooms(
      loop([
        [0, 0],
        [4200, 0],
        [4200, 3600],
        [0, 3600],
      ]),
    );
    expect(rooms).toHaveLength(1);
    expect(formatAreaM2(rooms[0]!.areaMm2)).toBe("15.12 m²");
  });

  it("is independent of drawing direction", () => {
    const rooms = detectRooms(
      loop([
        [0, 0],
        [0, 3600],
        [4200, 3600],
        [4200, 0],
      ]),
    );
    expect(rooms.map((r) => r.areaMm2)).toEqual([15_120_000]);
  });

  it("finds two rooms sharing a wall (T-junctions are split)", () => {
    // 6 m × 4 m outline with a partition at x = 2500 from top to bottom.
    const walls = [
      ...loop([
        [0, 0],
        [6000, 0],
        [6000, 4000],
        [0, 4000],
      ]),
      { a: [2500, 0], b: [2500, 4000] } as Segment,
    ];
    const rooms = detectRooms(walls);
    expect(rooms.map((r) => r.areaMm2)).toEqual([14_000_000, 10_000_000]);
  });

  it("handles an L-shaped room and ignores dangling walls", () => {
    const walls = [
      ...loop([
        [0, 0],
        [5000, 0],
        [5000, 2000],
        [2000, 2000],
        [2000, 4000],
        [0, 4000],
      ]),
      { a: [5000, 2000], b: [7000, 2000] } as Segment, // dangling
      { a: [1000, 1000], b: [1500, 1500] } as Segment, // floating
    ];
    const rooms = detectRooms(walls);
    expect(rooms.map((r) => r.areaMm2)).toEqual([14_000_000]);
  });

  it("returns nothing for an open polyline", () => {
    expect(
      detectRooms([
        { a: [0, 0], b: [4000, 0] },
        { a: [4000, 0], b: [4000, 3000] },
      ]),
    ).toEqual([]);
  });

  it("splits crossing walls", () => {
    const split = splitSegments([
      { a: [0, 1000], b: [2000, 1000] },
      { a: [1000, 0], b: [1000, 2000] },
    ]);
    expect(split).toHaveLength(4);
  });

  it("detects a grid of four rooms", () => {
    const walls = [
      ...loop([
        [0, 0],
        [4000, 0],
        [4000, 4000],
        [0, 4000],
      ]),
      { a: [2000, 0], b: [2000, 4000] } as Segment,
      { a: [0, 2000], b: [4000, 2000] } as Segment,
    ];
    expect(detectRooms(walls).map((r) => r.areaMm2)).toEqual([4e6, 4e6, 4e6, 4e6]);
  });
});

describe("room helpers", () => {
  it("centroid and point-in-polygon", () => {
    const square: [number, number][] = [
      [0, 0],
      [2000, 0],
      [2000, 2000],
      [0, 2000],
    ];
    expect(polygonCentroid(square)).toEqual([1000, 1000]);
    expect(pointInPolygon([1000, 1000], square)).toBe(true);
    expect(pointInPolygon([3000, 1000], square)).toBe(false);
  });

  it("syncRooms keeps metadata when walls move and creates new rooms", () => {
    const before = [
      {
        id: "r1",
        name: "Living",
        polygon: [
          [0, 0],
          [4000, 0],
          [4000, 3000],
          [0, 3000],
        ] as [number, number][],
      },
    ];
    const after = detectRooms([
      ...loop([
        [0, 0],
        [4500, 0],
        [4500, 3000],
        [0, 3000],
      ]),
      ...loop([
        [4500, 0],
        [7000, 0],
        [7000, 3000],
        [4500, 3000],
      ]),
    ]);
    const synced = syncRooms(before, after, (polygon, i) => ({ id: `new${i}`, name: "", polygon }));
    expect(synced.map((r) => r.id).sort()).toEqual(["new1", "r1"]);
    expect(synced.find((r) => r.id === "r1")!.name).toBe("Living");
  });
});
