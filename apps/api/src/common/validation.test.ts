import "reflect-metadata";
import { BadRequestException } from "@nestjs/common";
import { IsInt, IsPositive, IsString } from "class-validator";
import { describe, expect, it } from "vitest";
import { createValidationPipe } from "./validation.js";

class ProductDimensionsDto {
  @IsString()
  sku!: string;

  @IsInt()
  @IsPositive()
  widthMm!: number;
}

describe("global validation pipe", () => {
  const pipe = createValidationPipe();
  const meta = { type: "body", metatype: ProductDimensionsDto } as const;

  it("accepts valid input and converts it to the DTO class", async () => {
    const out = await pipe.transform({ sku: "SOFA-1", widthMm: 2000 }, meta);
    expect(out).toBeInstanceOf(ProductDimensionsDto);
  });

  it("rejects non-integer mm with VALIDATION_FAILED and per-field details", async () => {
    const err = await pipe.transform({ sku: "SOFA-1", widthMm: 200.5 }, meta).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    const body = (err as BadRequestException).getResponse() as Record<string, unknown>;
    expect(body["code"]).toBe("VALIDATION_FAILED");
    expect(body["details"]).toEqual([
      { field: "widthMm", errors: [expect.stringMatching(/integer/)] },
    ]);
  });

  it("rejects unknown fields", async () => {
    const err = await pipe
      .transform({ sku: "SOFA-1", widthMm: 2000, isAdmin: true }, meta)
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
  });
});
