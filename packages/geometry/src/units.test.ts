import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type DisplayUnit,
  assertMm,
  cmToMm,
  feetInchesToMm,
  formatLength,
  inchesToMm,
  isMm,
  mToMm,
  mmToCm,
  mmToM,
} from "./units.js";

interface UnitFixtures {
  mmToM: { mm: number; m: number }[];
  mToMm: { m: number; mm: number }[];
  inchesToMm: { inches: number; mm: number }[];
  feetInchesToMm: { feet: number; inches: number; mm: number }[];
  formatLength: { mm: number; unit: DisplayUnit; text: string }[];
}

const fixtures = JSON.parse(
  readFileSync(new URL("../fixtures/units.json", import.meta.url), "utf8"),
) as UnitFixtures;

describe("unit conversion (shared fixtures)", () => {
  it.each(fixtures.mmToM)("mmToM($mm) = $m", ({ mm, m }) => {
    expect(mmToM(mm)).toBeCloseTo(m, 12);
  });

  it.each(fixtures.mToMm)("mToMm($m) = $mm", ({ m, mm }) => {
    expect(mToMm(m)).toBe(mm);
  });

  it.each(fixtures.inchesToMm)("inchesToMm($inches) = $mm", ({ inches, mm }) => {
    expect(inchesToMm(inches)).toBe(mm);
  });

  it.each(fixtures.feetInchesToMm)("feetInchesToMm($feet, $inches) = $mm", (c) => {
    expect(feetInchesToMm(c.feet, c.inches)).toBe(c.mm);
  });

  it.each(fixtures.formatLength)("formatLength($mm, $unit) = $text", ({ mm, unit, text }) => {
    expect(formatLength(mm, unit)).toBe(text);
  });
});

describe("unit guards", () => {
  it("mToMm always returns an integer", () => {
    for (const m of [0.1, 0.2, 0.3, 1 / 3, 2.71828]) {
      expect(Number.isInteger(mToMm(m))).toBe(true);
    }
  });

  it("round-trips cm", () => {
    expect(cmToMm(mmToCm(1855))).toBe(1855);
  });

  it("rejects non-integer mm", () => {
    expect(isMm(12.5)).toBe(false);
    expect(isMm("12")).toBe(false);
    expect(isMm(12)).toBe(true);
    expect(() => assertMm(0.5, "width")).toThrow(/width must be an integer/);
  });

  it("never returns negative zero", () => {
    expect(Object.is(mToMm(-0.0001), 0)).toBe(true);
  });
});
