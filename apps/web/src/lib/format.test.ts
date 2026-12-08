import { describe, expect, it } from "vitest";
import { formatPrice, minorToMajorInput, parseList, parseMajorToMinor } from "./format";

describe("money helpers", () => {
  it("parses typed amounts into minor units without float drift", () => {
    expect(parseMajorToMinor("2999")).toBe(299_900);
    expect(parseMajorToMinor("2,999.50")).toBe(299_950);
    expect(parseMajorToMinor("0.29")).toBe(29);
    expect(parseMajorToMinor("1.005")).toBeNull();
    expect(parseMajorToMinor("-5")).toBeNull();
    expect(parseMajorToMinor("abc")).toBeNull();
  });

  it("round-trips through the input format", () => {
    expect(parseMajorToMinor(minorToMajorInput(299_950))).toBe(299_950);
  });

  it("formats AED for both locales", () => {
    expect(formatPrice(299_900, "AED", "en")).toMatch(/2,999\.00/);
    expect(formatPrice(299_900, "AED", "ar")).toMatch(/[٠-٩0-9]/);
  });

  it("splits comma lists", () => {
    expect(parseList(" oak, walnut ,,linen ")).toEqual(["oak", "walnut", "linen"]);
  });
});
