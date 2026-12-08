import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

export const MAX_LINE_QUANTITY = 99;
export const LINE_ISSUES = [
  "unpublished",
  "out_of_stock",
  "insufficient_stock",
  "price_changed",
] as const;
export type LineIssue = (typeof LINE_ISSUES)[number];

export class AddCartItemDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({ minimum: 1, maximum: MAX_LINE_QUANTITY, default: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_LINE_QUANTITY)
  quantity!: number;
}

export class SetQuantityDto {
  @ApiProperty({ minimum: 0, maximum: MAX_LINE_QUANTITY, description: "0 removes the line" })
  @IsInt()
  @Min(0)
  @Max(MAX_LINE_QUANTITY)
  quantity!: number;
}

export class BulkAddDto {
  @ApiProperty({
    type: AddCartItemDto,
    isArray: true,
    description: "E.g. every item of a room design",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AddCartItemDto)
  items!: AddCartItemDto[];
}

export class SkippedItemDto {
  @ApiProperty()
  variantId!: string;

  @ApiProperty({ enum: ["not_found", "unpublished", "out_of_stock", "insufficient_stock"] })
  reason!: "not_found" | "unpublished" | "out_of_stock" | "insufficient_stock";
}

export class CartLineDto {
  @ApiProperty()
  variantId!: string;

  @ApiProperty()
  productId!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  titleEn!: string;

  @ApiProperty()
  titleAr!: string;

  @ApiProperty()
  variantNameEn!: string;

  @ApiProperty()
  variantNameAr!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty({ type: String, nullable: true })
  imageUrl!: string | null;

  @ApiProperty()
  quantity!: number;

  @ApiProperty({ description: "Current price (minor units)" })
  unitPriceMinor!: number;

  @ApiProperty({ description: "Price when the item was added" })
  unitPriceAtAddMinor!: number;

  @ApiProperty()
  lineTotalMinor!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ description: "Units available now" })
  stock!: number;

  @ApiProperty()
  widthMm!: number;

  @ApiProperty()
  depthMm!: number;

  @ApiProperty()
  heightMm!: number;

  @ApiProperty({ enum: LINE_ISSUES, nullable: true, description: "Why this line needs attention" })
  issue!: LineIssue | null;
}

export class CartDto {
  @ApiProperty({ type: CartLineDto, isArray: true })
  items!: CartLineDto[];

  @ApiProperty({ description: "Total units in the cart" })
  itemCount!: number;

  @ApiProperty({ description: "Sum of lines that can be bought now" })
  subtotalMinor!: number;

  @ApiProperty()
  deliveryFeeMinor!: number;

  @ApiProperty()
  totalMinor!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ description: "Delivery is free from this subtotal" })
  freeDeliveryThresholdMinor!: number;

  @ApiProperty({ description: "False while any line is unavailable or short on stock" })
  canCheckout!: boolean;
}

export class BulkAddResultDto {
  @ApiProperty({ type: CartDto })
  cart!: CartDto;

  @ApiProperty({ type: SkippedItemDto, isArray: true })
  skipped!: SkippedItemDto[];
}
