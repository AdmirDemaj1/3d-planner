import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sceneJsonSchema } from "./json-schema.js";
import { SceneVersionError, migrateScene } from "./migrations.js";
import { SCHEMA_VERSION, scene } from "./schema.js";

const example = JSON.parse(
  readFileSync(new URL("../fixtures/example-scene.json", import.meta.url), "utf8"),
) as Record<string, unknown>;

/** Deep clone of the example so each test can mutate freely. */
function cloneExample(): {
  schemaVersion: number;
  units: string;
  floors: Array<
    Record<string, unknown> & { walls: unknown[]; openings: unknown[]; items: unknown[] }
  >;
} {
  return structuredClone(example) as ReturnType<typeof cloneExample>;
}

function issuesOf(input: unknown): string[] {
  const result = scene.safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

describe("scene schema v1", () => {
  it("validates the example scene from plan section 4 (Sprint 0 acceptance)", () => {
    expect(issuesOf(example)).toEqual([]);
    const parsed = scene.parse(example);
    expect(parsed.floors[0]?.walls[0]?.b).toEqual([4200, 0]);
  });

  it("rejects non-integer millimetres", () => {
    const s = cloneExample();
    (s.floors[0]!.walls[0] as { thickness: number }).thickness = 150.5;
    expect(issuesOf(s).join()).toMatch(/floors\.0\.walls\.0\.thickness/);
  });

  it("rejects units other than mm", () => {
    const s = cloneExample();
    s.units = "cm";
    expect(issuesOf(s).length).toBeGreaterThan(0);
  });

  it("rejects unknown properties (catches typos in the contract)", () => {
    const s = cloneExample();
    (s.floors[0]!.walls[0] as Record<string, unknown>)["thicknes"] = 100;
    expect(issuesOf(s).length).toBeGreaterThan(0);
  });

  it("rejects an opening on an unknown wall", () => {
    const s = cloneExample();
    (s.floors[0]!.openings[0] as { wallId: string }).wallId = "w404";
    expect(issuesOf(s).join()).toMatch(/unknown wall "w404"/);
  });

  it("rejects an opening that runs past the end of its wall", () => {
    const s = cloneExample();
    (s.floors[0]!.openings[0] as { offset: number }).offset = 3500;
    expect(issuesOf(s).join()).toMatch(/extends past the end of wall "w1"/);
  });

  it("rejects an opening taller than the ceiling", () => {
    const s = cloneExample();
    (s.floors[0]!.openings[0] as { height: number }).height = 2800;
    expect(issuesOf(s).join()).toMatch(/taller than wall/);
  });

  it("rejects duplicate ids on a floor", () => {
    const s = cloneExample();
    (s.floors[0]!.items[0] as { id: string }).id = "w1";
    expect(issuesOf(s).join()).toMatch(/Duplicate id "w1"/);
  });

  it("rejects zero-length walls", () => {
    const s = cloneExample();
    (s.floors[0]!.walls[0] as { b: number[] }).b = [0, 0];
    expect(issuesOf(s).join()).toMatch(/must differ/);
  });

  it("rejects rotations outside [0, 360)", () => {
    const s = cloneExample();
    (s.floors[0]!.items[0] as { rotY: number }).rotY = 360;
    expect(issuesOf(s).length).toBeGreaterThan(0);
  });
});

describe("migrateScene", () => {
  it("returns the parsed scene for the current version", () => {
    expect(migrateScene(example).schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("refuses scenes from the future", () => {
    expect(() => migrateScene({ ...example, schemaVersion: SCHEMA_VERSION + 1 })).toThrow(
      SceneVersionError,
    );
  });

  it("refuses input without a schemaVersion", () => {
    expect(() => migrateScene({ units: "mm" })).toThrow(SceneVersionError);
    expect(() => migrateScene(null)).toThrow(SceneVersionError);
  });

  it("applies registered migrations in order", () => {
    // A hypothetical pre-release v0 that stored `ceiling` instead of `ceilingHeight`.
    const legacy = {
      schemaVersion: 0,
      units: "mm",
      floors: [{ id: "f1", ceiling: 2600, walls: [], openings: [], rooms: [], items: [] }],
    };
    const registry = [
      {
        from: 0,
        migrate: (s: Record<string, unknown>) => ({
          ...s,
          schemaVersion: 1,
          floors: (s["floors"] as Array<Record<string, unknown>>).map(({ ceiling, ...f }) => ({
            ...f,
            ceilingHeight: ceiling,
          })),
        }),
      },
    ];
    expect(() => migrateScene(legacy)).toThrow(/No migration from schemaVersion 0/);
    expect(migrateScene(legacy, registry).floors[0]?.ceilingHeight).toBe(2600);
  });

  it("rejects a migration that skips a version", () => {
    const registry = [
      { from: 0, migrate: (s: Record<string, unknown>) => ({ ...s, schemaVersion: 5 }) },
    ];
    expect(() => migrateScene({ ...example, schemaVersion: 0 }, registry)).toThrow(/expected 1/);
  });
});

describe("JSON Schema export", () => {
  it("produces a draft 2020-12 schema with the version in its $id", () => {
    const js = sceneJsonSchema();
    expect(js["$schema"]).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(js["$id"]).toBe("https://homecraft.dev/schemas/scene.v1.schema.json");
    expect(JSON.stringify(js)).toContain('"ceilingHeight"');
  });
});

describe("own items (custom)", () => {
  const base = () => structuredClone(example) as { floors: { items: unknown[] }[] };
  const custom = {
    name: "My old bed",
    widthMm: 1600,
    depthMm: 2050,
    heightMm: 450,
    placement: "floor",
  };

  it("accepts a shopper's own item instead of a catalog variant", () => {
    const s = base();
    s.floors[0]!.items.push({
      id: "own1",
      custom: { ...custom, colour: "#a0522d" },
      pos: [500, 0, 500],
      rotY: 0,
    });
    expect(scene.safeParse(s).success).toBe(true);
  });

  it("needs exactly one of variantId or custom, with a valid size", () => {
    for (const item of [
      { id: "x", pos: [0, 0, 0], rotY: 0 },
      { id: "x", variantId: "v1", custom, pos: [0, 0, 0], rotY: 0 },
      { id: "x", custom: { ...custom, widthMm: 0 }, pos: [0, 0, 0], rotY: 0 },
      { id: "x", custom: { ...custom, colour: "red" }, pos: [0, 0, 0], rotY: 0 },
    ]) {
      const s = base();
      s.floors[0]!.items.push(item);
      expect(scene.safeParse(s).success).toBe(false);
    }
  });
});
