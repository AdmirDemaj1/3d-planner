import { describe, expect, it } from "vitest";
import { createIO, measure, processModel } from "./pipeline.js";
import { checkScale } from "./scale-check.js";
import { boxGlb } from "./test-models.js";

/** A 200 × 90 × 85 cm sofa (W × D × H). */
const SOFA = { width: 2000, depth: 900, height: 850 };

describe("checkScale (±2%)", () => {
  it("accepts small deviations", () => {
    expect(checkScale({ width: 2030, depth: 890, height: 850 }, SOFA).ok).toBe(true);
  });

  it("rejects a model 10% too large with a clear message", () => {
    const res = checkScale({ width: 2200, depth: 990, height: 935 }, SOFA);
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/width is 2200 mm, declared 2000 mm \(\+10\.0%\)/);
    expect(res.hints.join()).toMatch(/uniformly larger than declared by 10\.0%/);
  });

  it("recognises unit mistakes", () => {
    expect(
      checkScale({ width: 2_000_000, depth: 900_000, height: 850_000 }, SOFA).hints[0],
    ).toMatch(/millimetres/);
    expect(checkScale({ width: 200_000, depth: 90_000, height: 85_000 }, SOFA).hints[0]).toMatch(
      /centimetres/,
    );
    expect(checkScale({ width: 79, depth: 35, height: 33 }, SOFA).hints[0]).toMatch(/inches/);
  });

  it("recognises a model rotated 90° or exported Z-up", () => {
    expect(checkScale({ width: 900, depth: 2000, height: 850 }, SOFA).hints.join()).toMatch(
      /rotated 90°/,
    );
    expect(checkScale({ width: 2000, depth: 850, height: 900 }, SOFA).hints.join()).toMatch(/Z-up/);
  });
});

describe("processModel", () => {
  it("accepts a correct model, normalises it to the exact declared size and builds LODs", async () => {
    // 2.01 m wide (within 2%), placed off-centre and floating, like a careless export.
    const source = await boxGlb([2.01, 0.85, 0.9], { offset: [3, 1.2, -4] });
    const { result, lods } = await processModel(source, SOFA);

    expect(result.status).toBe("ready");
    expect(result.measuredMm).toEqual({ width: 2010, depth: 900, height: 850 });
    expect(lods).toHaveLength(3);
    expect(lods[0]!.byteLength).toBeLessThan(5 * 1024 * 1024);
    expect(result.report.checks.every((c) => c.ok)).toBe(true);

    // The optimised output measures exactly the declared size with its origin at the bottom centre.
    const io = await createIO();
    const out = measure(await io.readBinary(lods[0]!))!;
    expect(out.size).toEqual({ width: 2000, depth: 900, height: 850 });
    expect(out.min[1]).toBeCloseTo(0, 3);
    expect((out.min[0]! + out.max[0]!) / 2).toBeCloseTo(0, 3);
    expect((out.min[2]! + out.max[2]!) / 2).toBeCloseTo(0, 3);

    // Output is meshopt-compressed.
    const json = new TextDecoder().decode(lods[0]!.subarray(20, 20 + 4000));
    expect(json).toContain("EXT_meshopt_compression");
  });

  it("rejects a model scaled 10% too large (Sprint 2 acceptance)", async () => {
    const source = await boxGlb([2.2, 0.935, 0.99]);
    const { result, lods } = await processModel(source, SOFA);
    expect(result.status).toBe("rejected");
    expect(result.reason).toMatch(/does not match the declared size within ±2\.0%/);
    expect(result.reason).toMatch(/\+10\.0%/);
    expect(result.measuredMm).toEqual({ width: 2200, depth: 990, height: 935 });
    expect(lods).toHaveLength(0);
  });

  it("rejects a model rotated 90° around Y with a hint", async () => {
    const source = await boxGlb([2.0, 0.85, 0.9], { rotateY90: true });
    const { result } = await processModel(source, SOFA);
    expect(result.status).toBe("rejected");
    expect(result.report.hints.join()).toMatch(/rotated 90°/);
  });

  it("rejects files that are not glTF", async () => {
    const { result } = await processModel(new TextEncoder().encode("not a model"), SOFA);
    expect(result.status).toBe("rejected");
    expect(result.reason).toMatch(/not a valid glTF/);
    expect(result.report.validation.errors).toBeGreaterThan(0);
  });
});
