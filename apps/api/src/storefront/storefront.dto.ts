import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { CategoryDto, MediaDto, PLACEMENTS, type Placement } from "../catalog/dto/catalog.dto.js";

export const SORTS = ["relevance", "price_asc", "price_desc", "newest"] as const;
export type SortValue = (typeof SORTS)[number];

/** "grey,oak" or ["grey","oak"] → ["grey","oak"] (lower-cased, de-duplicated). */
const csv = ({ value }: { value: unknown }) => {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return [...new Set(raw.map((v) => String(v).trim().toLowerCase()).filter(Boolean))];
};
const bool = ({ value }: { value: unknown }) =>
  value === "true" || value === true ? true : value === "false" || value === false ? false : value;

export class SearchProductsQueryDto {
  @ApiPropertyOptional({ description: "Free text (typo tolerant, English and Arabic)" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ example: "sofas-armchairs" })
  @IsOptional()
  @Matches(/^[a-z0-9-]{1,80}$/)
  category?: string;

  @ApiPropertyOptional({ description: "Minimum price in minor units (fils), inclusive" })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minPriceMinor?: number;

  @ApiPropertyOptional({
    description: "Maximum price in minor units (fils), inclusive",
    example: 300000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxPriceMinor?: number;

  @ApiPropertyOptional({ description: "Width range in mm, inclusive", example: 1800 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  minWidthMm?: number;

  @ApiPropertyOptional({ example: 2200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  maxWidthMm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  minDepthMm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  maxDepthMm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  minHeightMm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  maxHeightMm?: number;

  @ApiPropertyOptional({ type: [String], description: "Comma-separated", example: "grey,beige" })
  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  colours?: string[];

  @ApiPropertyOptional({ type: [String], description: "Comma-separated" })
  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  materials?: string[];

  @ApiPropertyOptional({ type: [String], description: "Style tags, comma-separated" })
  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  styles?: string[];

  @ApiPropertyOptional({ description: "Only variants in stock" })
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  inStock?: boolean;

  @ApiPropertyOptional({ description: "Only variants with an approved 3D model" })
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  has3d?: boolean;

  @ApiPropertyOptional({ enum: SORTS, default: "relevance" })
  @IsOptional()
  @IsIn(SORTS)
  sort?: SortValue;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 48, default: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(48)
  pageSize?: number;
}

export class ProductCardDto {
  @ApiProperty()
  productId!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  titleEn!: string;

  @ApiProperty()
  titleAr!: string;

  @ApiProperty()
  categorySlug!: string;

  @ApiProperty({ description: "The best-matching variant" })
  variantId!: string;

  @ApiProperty()
  priceMinor!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  widthMm!: number;

  @ApiProperty()
  depthMm!: number;

  @ApiProperty()
  heightMm!: number;

  @ApiProperty()
  inStock!: boolean;

  @ApiProperty()
  has3d!: boolean;

  @ApiProperty({ type: String, nullable: true })
  imageUrl!: string | null;
}

export class FacetValueDto {
  @ApiProperty()
  value!: string;

  @ApiProperty({ description: "Matching variants" })
  count!: number;
}

export class SearchFacetsDto {
  @ApiProperty({ type: FacetValueDto, isArray: true })
  categories!: FacetValueDto[];

  @ApiProperty({ type: FacetValueDto, isArray: true })
  colours!: FacetValueDto[];

  @ApiProperty({ type: FacetValueDto, isArray: true })
  materials!: FacetValueDto[];

  @ApiProperty({ type: FacetValueDto, isArray: true })
  styles!: FacetValueDto[];
}

export class RangeDto {
  @ApiProperty()
  min!: number;

  @ApiProperty()
  max!: number;
}

export class SearchResultDto {
  @ApiProperty({ type: ProductCardDto, isArray: true })
  items!: ProductCardDto[];

  @ApiProperty({ description: "Matching products" })
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;

  @ApiProperty()
  totalPages!: number;

  @ApiProperty({ type: SearchFacetsDto })
  facets!: SearchFacetsDto;

  @ApiProperty({
    type: RangeDto,
    nullable: true,
    description: "Price range of matches (minor units)",
  })
  priceRange!: RangeDto | null;

  @ApiProperty({ type: RangeDto, nullable: true, description: "Width range of matches (mm)" })
  widthRange!: RangeDto | null;
}

export class SuggestionDto {
  @ApiProperty()
  slug!: string;

  @ApiProperty()
  titleEn!: string;

  @ApiProperty()
  titleAr!: string;

  @ApiProperty()
  categorySlug!: string;
}

export class PublicVariantDto {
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

  @ApiProperty({
    type: String,
    isArray: true,
    description: "Approved 3D model LODs (empty = none yet)",
  })
  modelUrls!: string[];
}

export class PublicProductDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  slug!: string;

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

  @ApiProperty({ enum: PLACEMENTS })
  placement!: Placement;

  @ApiProperty({ type: [String] })
  styleTags!: string[];

  @ApiProperty({ type: [String] })
  colours!: string[];

  @ApiProperty({ type: [String] })
  materials!: string[];

  @ApiProperty({ type: PublicVariantDto, isArray: true })
  variants!: PublicVariantDto[];

  @ApiProperty({ type: MediaDto, isArray: true })
  media!: MediaDto[];

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

export class SitemapEntryDto {
  @ApiProperty()
  slug!: string;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

/** Everything the planner needs about a variant to place, draw, check and price it. */
export class PlannerVariantDto {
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
  nameEn!: string;

  @ApiProperty()
  nameAr!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  categorySlug!: string;

  @ApiProperty({ enum: PLACEMENTS })
  placement!: Placement;

  @ApiProperty()
  widthMm!: number;

  @ApiProperty()
  depthMm!: number;

  @ApiProperty()
  heightMm!: number;

  @ApiProperty()
  priceMinor!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  stock!: number;

  @ApiProperty({
    type: String,
    isArray: true,
    description: "Approved model LODs (empty = draw a box)",
  })
  modelUrls!: string[];

  @ApiProperty({ type: String, nullable: true })
  imageUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  colour!: string | null;
}
