import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type PlanPoint,
  planToWorld,
  polygonAreaMm2,
  polygonPerimeterMm,
  signedPolygonAreaMm2,
} from "./polygon.js";
import { formatAreaM2 } from "./units.js";

interface PolygonFixtures {
  cases: {
    name: string;
    polygon: PlanPoint[];
    areaMm2: number;
    areaText: string;
    perimeterMm: number;
  }[];
}

const fixtures = JSON.parse(
  readFileSync(new URL("../fixtures/polygons.json", import.meta.url), "utf8"),
) as PolygonFixtures;

describe("polygon (shared fixtures)", () => {
  it.each(fixtures.cases)("$name", ({ polygon, areaMm2, areaText, perimeterMm }) => {
    expect(polygonAreaMm2(polygon)).toBe(areaMm2);
    expect(formatAreaM2(polygonAreaMm2(polygon))).toBe(areaText);
    expect(polygonPerimeterMm(polygon)).toBe(perimeterMm);
  });

  it("signed area changes sign with winding", () => {
    const ccw: PlanPoint[] = [
      [0, 0],
      [1000, 0],
      [1000, 1000],
      [0, 1000],
    ];
    expect(signedPolygonAreaMm2(ccw)).toBe(1_000_000);
    expect(signedPolygonAreaMm2([...ccw].reverse())).toBe(-1_000_000);
  });
});

describe("planToWorld", () => {
  it("maps plan [x, z] mm + elevation mm to world [x, y, z] metres", () => {
    expect(planToWorld([4200, 3600], 2700)).toEqual([4.2, 2.7, 3.6]);
    expect(planToWorld([1200, 1800])).toEqual([1.2, 0, 1.8]);
  });
});
