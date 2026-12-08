import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";

export const PLACEMENTS = ["floor", "wall", "ceiling", "on_surface", "outdoor"] as const;
export type Placement = (typeof PLACEMENTS)[number];
export const PRODUCT_STATUSES = ["draft", "in_review", "published", "archived"] as const;
export type ProductStatusValue = (typeof PRODUCT_STATUSES)[number];
export const ASSET_STATUSES = ["processing", "ready", "rejected", "failed"] as const;
export type AssetStatusValue = (typeof ASSET_STATUSES)[number];

/** Largest single dimension we accept: 20 m (a long outdoor pergola). */
export const MAX_DIMENSION_MM = 20_000;

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
const tags = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? [
        ...new Set(
          value
            .filter((v): v is string => typeof v === "string")
            .map((v) => v.trim().toLowerCase())
            .filter(Boolean),
        ),
      ]
    : value;

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export class CategoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: "sofas-armchairs" })
  slug!: string;

  @ApiProperty()
  nameEn!: string;

  @ApiProperty()
  nameAr!: string;

  @ApiProperty({ type: String, nullable: true })
  parentId!: string | null;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty({ enum: PLACEMENTS })
  placement!: Placement;
}

// ---------------------------------------------------------------------------
// 3D assets
// ---------------------------------------------------------------------------

export class DimensionsMmDto {
  @ApiProperty({ example: 2000 })
  width!: number;

  @ApiProperty({ example: 900 })
  depth!: number;

  @ApiProperty({ example: 850 })
  height!: number;
}

export class AssetDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ASSET_STATUSES })
  status!: AssetStatusValue;

  @ApiProperty({ type: DimensionsMmDto })
  declaredMm!: DimensionsMmDto;

  @ApiProperty({ type: DimensionsMmDto, nullable: true })
  measuredMm!: DimensionsMmDto | null;

  @ApiProperty()
  sourceBytes!: number;

  @ApiProperty({ type: Number, nullable: true })
  optimizedBytes!: number | null;

  @ApiProperty({
    type: String,
    isArray: true,
    description: "API paths of the optimised GLBs, most detailed first (LOD0, LOD1, LOD2)",
  })
  lodUrls!: string[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: "Why the model was rejected or failed",
  })
  error!: string | null;

  @ApiProperty({
    type: Object,
    nullable: true,
    description: "Pipeline report: checks, hints, sizes, timings",
  })
  report!: unknown;

  @ApiProperty({ format: "date-time" })
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true, format: "date-time" })
  processedAt!: string | null;
}

// ---------------------------------------------------------------------------
// Variants
// ---------------------------------------------------------------------------

export class CreateVariantDto {
  @ApiProperty({ example: "SOFA-OAK-GRY-3S" })
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/, {
    message: "sku must be 2–64 letters, digits, dot, dash or underscore",
  })
  sku!: string;

  @ApiPropertyOptional({ example: "Grey fabric" })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  nameEn?: string;

  @ApiPropertyOptional({ example: "قماش رمادي" })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  nameAr?: string;

  @ApiProperty({
    example: 299900,
    description: "Price in minor units (fils): 299900 = AED 2,999.00",
  })
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  priceMinor!: number;

  @ApiPropertyOptional({ example: "AED", default: "AED" })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiProperty({ example: 12 })
  @IsInt()
  @Min(0)
  stock!: number;

  @ApiProperty({ example: 2000, description: "Width in integer millimetres (X)" })
  @IsInt()
  @Min(1)
  @Max(MAX_DIMENSION_MM)
  widthMm!: number;

  @ApiProperty({ example: 900, description: "Depth in integer millimetres (Z)" })
  @IsInt()
  @Min(1)
  @Max(MAX_DIMENSION_MM)
  depthMm!: number;

  @ApiProperty({ example: 850, description: "Height in integer millimetres (Y)" })
  @IsInt()
  @Min(1)
  @Max(MAX_DIMENSION_MM)
  heightMm!: number;

  @ApiPropertyOptional({ example: 450 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DIMENSION_MM)
  seatHeightMm?: number;

  @ApiPropertyOptional({ example: 54000, description: "Weight in grams" })
  @IsOptional()
  @IsInt()
  @Min(1)
  weightG?: number;

  @ApiPropertyOptional({ example: "grey" })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  colour?: string;

  @ApiPropertyOptional({ example: "fabric" })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  material?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class UpdateVariantDto extends PartialType(CreateVariantDto) {}

export class VariantDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  nameEn!: string;

  @ApiProperty()
  nameAr!: string;

  @ApiProperty()
  priceMinor!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  stock!: number;

  @ApiProperty()
  widthMm!: number;

  @ApiProperty()
  depthMm!: number;

  @ApiProperty()
  heightMm!: number;

  @ApiProperty({ type: Number, nullable: true })
  seatHeightMm!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  weightG!: number | null;

  @ApiProperty({ type: String, nullable: true })
  colour!: string | null;

  @ApiProperty({ type: String, nullable: true })
  material!: string | null;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty({
    type: AssetDto,
    nullable: true,
    description: "Model shown in the planner (passed the scale check)",
  })
  activeAsset!: AssetDto | null;

  @ApiProperty({
    type: AssetDto,
    nullable: true,
    description: "Most recent upload, whatever its status",
  })
  latestAsset!: AssetDto | null;
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

export class CreateProductDto {
  @ApiProperty()
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ example: "Oslo 3-seat sofa" })
  @Transform(trim)
  @IsString()
  @Length(2, 200)
  titleEn!: string;

  @ApiProperty({ example: "كنبة أوسلو بثلاثة مقاعد" })
  @Transform(trim)
  @IsString()
  @Length(2, 200)
  titleAr!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  descriptionEn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  descriptionAr?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  brand?: string;

  @ApiPropertyOptional({
    enum: PLACEMENTS,
    nullable: true,
    description: "Overrides the category placement",
  })
  @IsOptional()
  @IsIn(PLACEMENTS)
  placement?: Placement | null;

  @ApiPropertyOptional({ type: [String], example: ["scandinavian", "minimal"] })
  @IsOptional()
  @Transform(tags)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  styleTags?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @Transform(tags)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  colours?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @Transform(tags)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  materials?: string[];
}

export class UpdateProductDto extends PartialType(CreateProductDto) {
  @ApiPropertyOptional({ enum: PRODUCT_STATUSES })
  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatusValue;
}

export class MediaDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ description: "API path of the image" })
  url!: string;

  @ApiProperty()
  contentType!: string;

  @ApiProperty()
  bytes!: number;

  @ApiProperty()
  altEn!: string;

  @ApiProperty()
  altAr!: string;

  @ApiProperty()
  sortOrder!: number;
}

export class ProductSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  titleEn!: string;

  @ApiProperty()
  titleAr!: string;

  @ApiProperty({ enum: PRODUCT_STATUSES })
  status!: ProductStatusValue;

  @ApiProperty({ type: CategoryDto })
  category!: CategoryDto;

  @ApiProperty()
  variantCount!: number;

  @ApiProperty({ description: "Variants with a model that passed the scale check" })
  variantsWith3d!: number;

  @ApiProperty({ type: Number, nullable: true, description: "Lowest variant price (minor units)" })
  fromPriceMinor!: number | null;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

export class ProductListDto {
  @ApiProperty({ type: ProductSummaryDto, isArray: true })
  items!: ProductSummaryDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;
}

export class ProductDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  vendorId!: string;

  @ApiProperty({ type: CategoryDto })
  category!: CategoryDto;

  @ApiProperty()
  titleEn!: string;

  @ApiProperty()
  titleAr!: string;

  @ApiProperty()
  descriptionEn!: string;

  @ApiProperty()
  descriptionAr!: string;

  @ApiProperty({ type: String, nullable: true })
  brand!: string | null;

  @ApiProperty({ enum: PLACEMENTS, nullable: true })
  placement!: Placement | null;

  @ApiProperty({ enum: PLACEMENTS, description: "Product placement, or the category default" })
  effectivePlacement!: Placement;

  @ApiProperty({ type: [String] })
  styleTags!: string[];

  @ApiProperty({ type: [String] })
  colours!: string[];

  @ApiProperty({ type: [String] })
  materials!: string[];

  @ApiProperty({ enum: PRODUCT_STATUSES })
  status!: ProductStatusValue;

  @ApiProperty({ type: VariantDto, isArray: true })
  variants!: VariantDto[];

  @ApiProperty({ type: MediaDto, isArray: true })
  media!: MediaDto[];

  @ApiProperty({ format: "date-time" })
  createdAt!: string;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

export class ListProductsQueryDto {
  @ApiPropertyOptional({ enum: PRODUCT_STATUSES })
  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatusValue;

  @ApiPropertyOptional({ description: "Search in titles and SKUs" })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

// ---------------------------------------------------------------------------
// Category management (admin)
// ---------------------------------------------------------------------------

export class CreateCategoryDto {
  @ApiProperty({ example: "kids-beds", description: "URL slug; cannot be changed later" })
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, {
    message: "slug must be lower-case words joined by dashes",
  })
  @MaxLength(80)
  slug!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  nameEn!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  nameAr!: string;

  @ApiProperty({ enum: PLACEMENTS })
  @IsIn(PLACEMENTS)
  placement!: Placement;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class UpdateCategoryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  nameEn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  nameAr?: string;

  @ApiPropertyOptional({ enum: PLACEMENTS })
  @IsOptional()
  @IsIn(PLACEMENTS)
  placement?: Placement;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class ReorderCategoriesDto {
  @ApiProperty({ type: [String], description: "All category ids in the new order" })
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID("all", { each: true })
  ids!: string[];
}

export class ReindexResultDto {
  @ApiProperty({ description: "Variant documents indexed" })
  documents!: number;
}
