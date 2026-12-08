import { describe, expect, it } from "vitest";
import { serializeForApi, toApiQuery, withParams } from "./search-params";

describe("toApiQuery", () => {
  it("converts the Sprint 4 acceptance filter from cm/AED to mm/fils", () => {
    expect(toApiQuery({ minW: "180", maxW: "220", maxPrice: "3000" }, "sofas-armchairs")).toEqual({
      category: "sofas-armchairs",
      minWidthMm: 1800,
      maxWidthMm: 2200,
      maxPriceMinor: 300_000,
      pageSize: 24,
    });
  });

  it("parses lists, booleans, sort and page; drops junk", () => {
    expect(
      toApiQuery({
        q: "  oak sofa ",
        colours: "Grey,beige,grey",
        inStock: "1",
        has3d: "0",
        sort: "price_desc",
        page: "2",
        minW: "wide",
        maxPrice: "-5",
      }),
    ).toEqual({
      q: "oak sofa",
      colours: ["grey", "beige"],
      inStock: true,
      sort: "price_desc",
      page: 2,
      pageSize: 24,
    });
    expect(toApiQuery({ sort: "cheapest", page: "0" })).toEqual({ pageSize: 24 });
  });

  it("accepts decimal centimetres", () => {
    expect(toApiQuery({ maxH: "85.5" }).maxHeightMm).toBe(855);
  });

  it("serialises lists for the API", () => {
    expect(serializeForApi({ colours: ["grey", "oak"], minWidthMm: 1800 })).toEqual({
      colours: "grey,oak",
      minWidthMm: 1800,
    });
  });
});

describe("withParams", () => {
  it("sets and removes keys and resets the page", () => {
    const current = new URLSearchParams("minW=180&page=3&sort=newest");
    expect(withParams(current, { maxW: "220", sort: undefined })).toBe("?minW=180&maxW=220");
    expect(withParams(current, { page: "4" })).toBe("?minW=180&page=4&sort=newest");
  });
});
