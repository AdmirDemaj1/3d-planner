import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

export const EMIRATES = [
  "abu-dhabi",
  "dubai",
  "sharjah",
  "ajman",
  "umm-al-quwain",
  "ras-al-khaimah",
  "fujairah",
] as const;
export type Emirate = (typeof EMIRATES)[number];

export const ORDER_STATUSES = ["placed", "confirmed", "shipped", "delivered", "cancelled"] as const;
export type OrderStatusValue = (typeof ORDER_STATUSES)[number];
export const PAYMENT_STATUSES = ["pending", "paid", "refunded", "failed"] as const;
export type PaymentStatusValue = (typeof PAYMENT_STATUSES)[number];

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class ShippingAddressDto {
  @ApiProperty({ example: "Sara Ahmed" })
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  fullName!: string;

  @ApiProperty({ example: "+971501234567" })
  @Transform(trim)
  @IsPhoneNumber()
  phone!: string;

  @ApiProperty({ enum: EMIRATES })
  @IsIn(EMIRATES)
  emirate!: Emirate;

  @ApiProperty({ example: "Dubai Marina" })
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  area!: string;

  @ApiProperty({ example: "Al Marsa Street" })
  @Transform(trim)
  @IsString()
  @Length(2, 200)
  street!: string;

  @ApiProperty({ example: "Marina Heights, Tower B" })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  building!: string;

  @ApiPropertyOptional({ example: "1204" })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  apartment?: string;

  @ApiPropertyOptional({ description: "Delivery instructions" })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CheckoutDto {
  @ApiProperty({ type: ShippingAddressDto })
  @ValidateNested()
  @Type(() => ShippingAddressDto)
  shippingAddress!: ShippingAddressDto;

  @ApiProperty({ example: "pay_on_delivery" })
  @IsString()
  @MaxLength(40)
  paymentMethod!: string;

  @ApiProperty({
    description: "The total the shopper saw. Checkout fails with PRICE_CHANGED if it differs.",
    example: 309900,
  })
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  expectedTotalMinor!: number;

  @ApiPropertyOptional({ enum: ["en", "ar"] })
  @IsOptional()
  @IsIn(["en", "ar"])
  locale?: "en" | "ar";
}

export class PaymentMethodDto {
  @ApiProperty({ example: "pay_on_delivery" })
  id!: string;

  @ApiProperty()
  online!: boolean;
}

export class CheckoutOptionsDto {
  @ApiProperty({ type: PaymentMethodDto, isArray: true })
  paymentMethods!: PaymentMethodDto[];

  @ApiProperty({ enum: EMIRATES, isArray: true })
  emirates!: Emirate[];

  @ApiProperty()
  deliveryFeeMinor!: number;

  @ApiProperty()
  freeDeliveryThresholdMinor!: number;
}

export class OrderItemDto {
  @ApiProperty()
  productSlug!: string;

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

  @ApiProperty()
  unitPriceMinor!: number;

  @ApiProperty()
  quantity!: number;

  @ApiProperty()
  lineTotalMinor!: number;

  @ApiProperty()
  widthMm!: number;

  @ApiProperty()
  depthMm!: number;

  @ApiProperty()
  heightMm!: number;
}

export class OrderEventDto {
  @ApiProperty({ enum: ORDER_STATUSES })
  status!: OrderStatusValue;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ format: "date-time" })
  at!: string;
}

export class OrderCustomerDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;
}

export class OrderDto {
  @ApiProperty({ example: "HC-001042" })
  number!: string;

  @ApiProperty({ enum: ORDER_STATUSES })
  status!: OrderStatusValue;

  @ApiProperty()
  paymentMethod!: string;

  @ApiProperty({ enum: PAYMENT_STATUSES })
  paymentStatus!: PaymentStatusValue;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  subtotalMinor!: number;

  @ApiProperty()
  deliveryFeeMinor!: number;

  @ApiProperty()
  totalMinor!: number;

  @ApiProperty({ type: ShippingAddressDto })
  shippingAddress!: ShippingAddressDto;

  @ApiProperty({ type: String, nullable: true })
  trackingNumber!: string | null;

  @ApiProperty({ type: String, nullable: true })
  cancelledReason!: string | null;

  @ApiProperty({ format: "date-time" })
  placedAt!: string;

  @ApiProperty({ type: OrderItemDto, isArray: true })
  items!: OrderItemDto[];

  @ApiProperty({ type: OrderEventDto, isArray: true })
  events!: OrderEventDto[];

  @ApiProperty({ description: "Whether the shopper can still cancel" })
  cancellable!: boolean;

  @ApiPropertyOptional({ type: OrderCustomerDto, description: "Admin views only" })
  customer?: OrderCustomerDto;

  @ApiPropertyOptional({ description: "Online payments: where to pay (none yet)" })
  paymentRedirectUrl?: string;
}

export class OrderSummaryDto {
  @ApiProperty()
  number!: string;

  @ApiProperty({ enum: ORDER_STATUSES })
  status!: OrderStatusValue;

  @ApiProperty({ enum: PAYMENT_STATUSES })
  paymentStatus!: PaymentStatusValue;

  @ApiProperty()
  totalMinor!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  itemCount!: number;

  @ApiProperty({ format: "date-time" })
  placedAt!: string;

  @ApiPropertyOptional({ description: "Admin views only" })
  customerEmail?: string;
}

export class OrderListDto {
  @ApiProperty({ type: OrderSummaryDto, isArray: true })
  items!: OrderSummaryDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;
}

export class ListOrdersQueryDto {
  @ApiPropertyOptional({ enum: ORDER_STATUSES })
  @IsOptional()
  @IsIn(ORDER_STATUSES)
  status?: OrderStatusValue;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class UpdateOrderStatusDto {
  @ApiProperty({ enum: ["confirmed", "shipped", "delivered", "cancelled"] })
  @IsIn(["confirmed", "shipped", "delivered", "cancelled"])
  status!: "confirmed" | "shipped" | "delivered" | "cancelled";

  @ApiPropertyOptional({ description: "Courier tracking number (when shipping)" })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  trackingNumber?: string;

  @ApiPropertyOptional({ description: "Shown in the order timeline; required to cancel" })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 500)
  note?: string;
}

export class CancelOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string;
}
