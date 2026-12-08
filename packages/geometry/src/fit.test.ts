import { describe, expect, it } from "vitest";
import {
  type FitFloor,
  type FitItem,
  checkFit,
  convexOverlap,
  distancesToWalls,
  itemFootprint,
  mountOnWall,
} from "./fit.js";

/**
 * A 5 m × 4 m room, 100 mm walls. The bottom wall runs right → left (5000 → 0), so its door at
 * offset 3500 spans x = 600–1500; hinged at x = 1500 it swings into the room (z < 4000).
 */
const floor: FitFloor = {
  ceilingHeight: 2700,
  walls: [
    { id: "top", a: [0, 0], b: [5000, 0], thickness: 100 },
    { id: "right", a: [5000, 0], b: [5000, 4000], thickness: 100 },
    { id: "bottom", a: [5000, 4000], b: [0, 4000], thickness: 100 },
    { id: "left", a: [0, 4000], b: [0, 0], thickness: 100 },
  ],
  openings: [
    {
      id: "door",
      wallId: "bottom",
      type: "door",
      offset: 3500,
      width: 900,
      height: 2100,
      swing: "in-left",
    },
    {
      id: "win",
      wallId: "top",
      type: "window",
      offset: 2000,
      width: 1200,
      height: 1200,
      sillHeight: 900,
    },
  ],
  rooms: [
    {
      polygon: [
        [0, 0],
        [5000, 0],
        [5000, 4000],
        [0, 4000],
      ],
    },
  ],
};

const sofa = (overrides: Partial<FitItem> = {}): FitItem => ({
  id: "sofa",
  pos: [2500, 0, 2000],
  rotY: 0,
  widthMm: 2000,
  depthMm: 900,
  heightMm: 850,
  placement: "floor",
  ...overrides,
});
const codes = (items: FitItem[]) => checkFit(floor, items).map((w) => `${w.itemId}:${w.code}`);

describe("footprints", () => {
  it("is width × depth, rotated around +Y", () => {
    expect(itemFootprint(sofa())).toEqual([
      [1500, 1550],
      [3500, 1550],
      [3500, 2450],
      [1500, 2450],
    ]);
    const turned = itemFootprint(sofa({ rotY: 90 })).map(([x, z]) => [
      Math.round(x),
      Math.round(z),
    ]);
    // Rotated 90°: 900 wide along x, 2000 deep along z.
    const xs = turned.map((p) => p[0]!);
    const zs = turned.map((p) => p[1]!);
    expect(Math.max(...xs) - Math.min(...xs)).toBe(900);
    expect(Math.max(...zs) - Math.min(...zs)).toBe(2000);
  });

  it("measures convex overlap (0 when touching or apart)", () => {
    const a: [number, number][] = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ];
    expect(
      convexOverlap(
        a,
        a.map(([x, z]) => [x + 50, z] as [number, number]),
      ),
    ).toBe(50);
    expect(
      convexOverlap(
        a,
        a.map(([x, z]) => [x + 100, z] as [number, number]),
      ),
    ).toBe(0);
    expect(
      convexOverlap(
        a,
        a.map(([x, z]) => [x + 300, z] as [number, number]),
      ),
    ).toBe(0);
  });
});

describe("checkFit", () => {
  it("a well-placed sofa has no warnings", () => {
    expect(codes([sofa()])).toEqual([]);
  });

  it("Sprint 7 acceptance: an item overlapping a wall warns", () => {
    expect(codes([sofa({ pos: [1000, 0, 400] })])).toContain("sofa:wall_collision");
  });

  it("Sprint 7 acceptance: an item blocking a door swing warns", () => {
    expect(codes([sofa({ pos: [1000, 0, 3400], widthMm: 1000, depthMm: 600 })])).toContain(
      "sofa:blocks_door",
    );
    // The same item on the far side of the room is fine.
    expect(codes([sofa({ pos: [4000, 0, 3400], widthMm: 1000, depthMm: 600 })])).toEqual([]);
  });

  it("keeps the walkway in front of a door clear (800 mm by default)", () => {
    // Clear of the swing arc but within 800 mm of the doorway.
    const stool = sofa({ pos: [650, 0, 3260], widthMm: 200, depthMm: 120, heightMm: 450 });
    expect(codes([stool])).toEqual(["sofa:blocks_walkway"]);
  });

  it("warns when items overlap, but not for rugs or for items stacked on a surface", () => {
    const table = sofa({
      id: "table",
      pos: [2500, 0, 2300],
      widthMm: 1000,
      depthMm: 600,
      heightMm: 450,
    });
    expect(codes([sofa(), table])).toEqual(
      expect.arrayContaining(["sofa:item_collision", "table:item_collision"]),
    );
    const rug = sofa({ id: "rug", widthMm: 2400, depthMm: 1700, heightMm: 10 });
    expect(codes([sofa(), rug])).toEqual([]);
    const lamp = sofa({
      id: "lamp",
      pos: [2500, 450, 2300],
      widthMm: 300,
      depthMm: 300,
      heightMm: 500,
      placement: "on_surface",
    });
    expect(codes([table, lamp])).toEqual([]);
  });

  it("warns about items taller than the ceiling and outside the room", () => {
    expect(codes([sofa({ heightMm: 2800 })])).toContain("sofa:too_tall");
    expect(codes([sofa({ pos: [8000, 0, 2000] })])).toContain("sofa:outside_room");
  });

  it("wall items: no collision with their own wall, but they must not cover a window", () => {
    const placed = mountOnWall(floor.walls[0]!, 2600, 300, [2500, 2000]);
    const shelf: FitItem = {
      id: "shelf",
      pos: [placed.x, 1200, placed.z],
      rotY: placed.rotY,
      widthMm: 800,
      depthMm: 300,
      heightMm: 400,
      placement: "wall",
      wallId: "top",
    };
    expect(codes([shelf])).toEqual(["shelf:covers_window"]);
    expect(codes([{ ...shelf, pos: [shelf.pos[0], 2200, shelf.pos[2]] }])).toEqual([]); // above the window
  });
});

describe("wall helpers", () => {
  it("mounts items flush on the room side, facing into the room", () => {
    const m = mountOnWall(floor.walls[0]!, 1000, 300, [2500, 2000]);
    expect(m).toEqual({ x: 1000, z: 200, rotY: 0 }); // 50 (half wall) + 150 (half depth), facing +Z
    const left = mountOnWall(floor.walls[3]!, 1000, 300, [2500, 2000]);
    expect(left.x).toBeCloseTo(200);
    expect(left.rotY).toBeCloseTo(90);
  });

  it("measures distances from each side to the wall faces", () => {
    const d = distancesToWalls(sofa({ pos: [1500, 0, 2000] }), floor.walls)
      .map((x) => x.distanceMm)
      .sort((a, b) => a - b);
    // left: 1500 - 1000 - 50 = 450; top: 2000 - 450 - 50 = 1500; bottom: 1500; right: 5000 - 2500 - 50 = 2450
    expect(d).toEqual([450, 1500, 1500, 2450]);
  });
});
