import { describe, expect, it } from "vitest";
import { snapAngle, snapToGrid, snapToPoints } from "./snap.js";
import {
  doorSwingArc,
  openingsOverlap,
  placeOpening,
  projectOntoWall,
  wallLength,
  wallOutline,
  withWallLength,
} from "./walls.js";

const wall = { a: [0, 0] as [number, number], b: [4200, 0] as [number, number], thickness: 150 };

describe("walls and openings", () => {
  it("measures and resizes walls (a stays fixed)", () => {
    expect(wallLength(wall)).toBe(4200);
    expect(withWallLength(wall, 3000).b).toEqual([3000, 0]);
    expect(withWallLength({ ...wall, b: [0, 2000] }, 3600).b).toEqual([0, 3600]);
  });

  it("projects points onto the wall", () => {
    expect(projectOntoWall(wall, [1000, 300])).toMatchObject({ offset: 1000, distance: 300 });
    expect(projectOntoWall(wall, [-500, 0]).offset).toBe(0);
  });

  it("places openings centred on the cursor but inside the wall", () => {
    expect(placeOpening(wall, 1000, 900)).toBe(550);
    expect(placeOpening(wall, 100, 900)).toBe(50); // clamped to the start margin
    expect(placeOpening(wall, 4200, 900)).toBe(4200 - 50 - 900); // clamped to the end margin
    expect(placeOpening({ a: [0, 0], b: [800, 0] }, 400, 900)).toBeNull(); // wall too short
  });

  it("detects overlapping openings", () => {
    expect(openingsOverlap({ offset: 0, width: 900 }, { offset: 800, width: 900 })).toBe(true);
    expect(openingsOverlap({ offset: 0, width: 900 }, { offset: 900, width: 900 })).toBe(false);
  });

  it("builds the wall footprint from its thickness", () => {
    expect(wallOutline(wall)).toEqual([
      [0, 75],
      [4200, 75],
      [4200, -75],
      [0, -75],
    ]);
  });

  it("computes door swing arcs (none for sliding doors)", () => {
    const arc = doorSwingArc(wall, { offset: 600, width: 900, swing: "in-left" })!;
    expect(arc.hinge).toEqual([600, 0]);
    expect(arc.radius).toBe(900);
    expect(arc.endAngle - arc.startAngle).toBeCloseTo(Math.PI / 2);
    expect(doorSwingArc(wall, { offset: 600, width: 900, swing: "sliding" })).toBeNull();
  });
});

describe("snapping", () => {
  it("snaps to 0/45/90° within tolerance, keeping length", () => {
    const [x, z] = snapAngle([0, 0], [1000, 50]);
    expect(z).toBeCloseTo(0);
    expect(x).toBeCloseTo(Math.hypot(1000, 50));
    const diag = snapAngle([0, 0], [1000, 980]);
    expect(diag[0]).toBeCloseTo(diag[1]);
    expect(snapAngle([0, 0], [1000, 400])).toEqual([1000, 400]); // 21.8°: not snapped
  });

  it("snaps to nearby points and to the grid", () => {
    expect(
      snapToPoints(
        [1010, 5],
        [
          [1000, 0],
          [0, 0],
        ],
        50,
      ),
    ).toEqual([1000, 0]);
    expect(snapToPoints([1100, 5], [[1000, 0]], 50)).toBeNull();
    expect(snapToGrid([1049, 1051], 100)).toEqual([1000, 1100]);
  });
});
