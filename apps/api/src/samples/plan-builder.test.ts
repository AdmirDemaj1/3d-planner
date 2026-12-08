import { detectRooms, polygonAreaMm2 } from "@homecraft/geometry";
import { scene as sceneSchema } from "@homecraft/scene-schema";
import { describe, expect, it } from "vitest";
import { EXTERIOR_WALL_MM, INTERIOR_WALL_MM, buildPlan } from "./plan-builder.js";
import { SAMPLE_SPECS } from "./sample-specs.js";

describe("buildPlan", () => {
  it("turns two rooms into deduplicated walls with interior/exterior thickness", () => {
    const scene = buildPlan({
      rooms: [
        { type: "living", name: "Living", rect: [0, 0, 4000, 3000] },
        { type: "kitchen", name: "Kitchen", rect: [4000, 0, 3000, 3000] },
      ],
      openings: [{ type: "door", at: [4000, 1500], width: 900 }],
    });
    const floor = scene.floors[0]!;
    expect(floor.walls).toHaveLength(7); // 2 × 4 edges, one shared
    expect(floor.walls.filter((w) => w.thickness === INTERIOR_WALL_MM)).toHaveLength(1);
    expect(floor.walls.filter((w) => w.thickness === EXTERIOR_WALL_MM)).toHaveLength(6);
    expect(floor.rooms.map((r) => [r.name, polygonAreaMm2(r.polygon)])).toEqual([
      ["Living", 12_000_000],
      ["Kitchen", 9_000_000],
    ]);
    const shared = floor.walls.find((w) => w.thickness === INTERIOR_WALL_MM)!;
    expect(floor.openings[0]).toMatchObject({
      wallId: shared.id,
      offset: 1050,
      width: 900,
      swing: "in-left",
    });
  });

  it("rejects openings that are not on a wall", () => {
    expect(() =>
      buildPlan({
        rooms: [{ type: "living", name: "L", rect: [0, 0, 4000, 3000] }],
        openings: [{ type: "door", at: [2000, 1500], width: 900 }],
      }),
    ).toThrow(/not on a wall/);
  });
});

describe("sample plan library", () => {
  it("has at least 15 plans covering every type", () => {
    expect(SAMPLE_SPECS.length).toBeGreaterThanOrEqual(15);
    expect(new Set(SAMPLE_SPECS.map((s) => s.type))).toEqual(
      new Set(["studio", "one_bedroom", "two_bedroom", "three_bedroom", "villa", "office", "room"]),
    );
    expect(new Set(SAMPLE_SPECS.map((s) => s.slug)).size).toBe(SAMPLE_SPECS.length);
  });

  it.each(SAMPLE_SPECS)("$slug builds a valid scene whose rooms all have names", ({ plan }) => {
    const scene = buildPlan(plan);
    expect(sceneSchema.safeParse(scene).success).toBe(true);
    const floor = scene.floors[0]!;
    // Every specified room is detected (no gaps or overlaps), with its metadata.
    expect(floor.rooms).toHaveLength(plan.rooms.length);
    expect(floor.rooms.every((r) => r.name)).toBe(true);
    // Room areas add up to the specified rectangles.
    const total = floor.rooms.reduce((sum, r) => sum + polygonAreaMm2(r.polygon), 0);
    expect(total).toBe(plan.rooms.reduce((sum, r) => sum + r.rect[2] * r.rect[3], 0));
    // Re-detecting from the walls gives the same rooms (what the editor will see).
    expect(detectRooms(floor.walls)).toHaveLength(plan.rooms.length);
    expect(floor.openings).toHaveLength(plan.openings.length);
  });
});
