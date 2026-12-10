import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Min,
} from "class-validator";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export const SAMPLE_TYPES = [
  "studio",
  "one_bedroom",
  "two_bedroom",
  "three_bedroom",
  "villa",
  "office",
  "room",
] as const;
export type SampleTypeValue = (typeof SAMPLE_TYPES)[number];
export const HOME_SOURCES = ["blank", "sample", "upload", "photos", "shared"] as const;
export const DESIGN_STATUSES = ["draft", "ai_proposal", "final"] as const;

const SCENE_DOC = "Scene JSON (packages/scene-schema, units: mm)";

export class SampleSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  nameEn!: string;

  @ApiProperty()
  nameAr!: string;

  @ApiProperty({ enum: SAMPLE_TYPES })
  type!: SampleTypeValue;

  @ApiProperty({ description: "Total room area in mm²" })
  areaMm2!: number;

  @ApiProperty()
  roomCount!: number;

  @ApiProperty()
  published!: boolean;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty({
    type: "object",
    additionalProperties: true,
    description: `${SCENE_DOC}, for previews`,
  })
  scene!: Record<string, unknown>;
}

export class CreateSampleDto {
  @ApiProperty({ example: "two-bedroom-garden" })
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  @Length(2, 80)
  slug!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  nameEn!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  nameAr!: string;

  @ApiProperty({ enum: SAMPLE_TYPES })
  @IsIn(SAMPLE_TYPES)
  type!: SampleTypeValue;
}

export class UpdateSampleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  nameEn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  nameAr?: string;

  @ApiPropertyOptional({ enum: SAMPLE_TYPES })
  @IsOptional()
  @IsIn(SAMPLE_TYPES)
  type?: SampleTypeValue;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  published?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class SaveSceneDto {
  @ApiProperty({ type: "object", additionalProperties: true, description: SCENE_DOC })
  @IsObject()
  scene!: Record<string, unknown>;

  @ApiProperty({
    description:
      "The revision this edit is based on; 409 REVISION_CONFLICT if it is not the latest",
  })
  @IsInt()
  @Min(1)
  baseRevision!: number;
}

export class SaveSampleSceneDto {
  @ApiProperty({ type: "object", additionalProperties: true, description: SCENE_DOC })
  @IsObject()
  scene!: Record<string, unknown>;
}

export class SaveResultDto {
  @ApiProperty()
  revision!: number;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;

  @ApiProperty()
  areaMm2!: number;
}

export class CreateHomeDto {
  @ApiProperty({ example: "Our apartment" })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name!: string;

  @ApiPropertyOptional({ description: "Copy this sample plan; omit to start from a blank plan" })
  @IsOptional()
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  sampleSlug?: string;
}

export class UpdateNameDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name!: string;
}

export class DesignSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: DESIGN_STATUSES })
  status!: (typeof DESIGN_STATUSES)[number];

  @ApiProperty()
  revision!: number;

  @ApiProperty()
  areaMm2!: number;

  @ApiProperty()
  roomCount!: number;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

export class HomeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: HOME_SOURCES })
  source!: (typeof HOME_SOURCES)[number];

  @ApiProperty({ type: String, nullable: true, description: "Sample it was copied from" })
  sampleSlug!: string | null;

  @ApiProperty({ type: DesignSummaryDto, isArray: true })
  designs!: DesignSummaryDto[];

  @ApiProperty({ format: "date-time" })
  createdAt!: string;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

export class DesignDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  homeId!: string;

  @ApiProperty()
  homeName!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: DESIGN_STATUSES })
  status!: (typeof DESIGN_STATUSES)[number];

  @ApiProperty()
  revision!: number;

  @ApiProperty({ type: "object", additionalProperties: true, description: SCENE_DOC })
  scene!: Record<string, unknown>;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

export const BOM_STATUSES = [
  "in_stock",
  "insufficient_stock",
  "out_of_stock",
  "unavailable",
] as const;

export class BomLineDto {
  @ApiProperty()
  variantId!: string;

  @ApiProperty({ type: String, nullable: true })
  productId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  slug!: string | null;

  @ApiProperty()
  titleEn!: string;

  @ApiProperty()
  titleAr!: string;

  @ApiProperty()
  variantNameEn!: string;

  @ApiProperty()
  variantNameAr!: string;

  @ApiProperty({ type: String, nullable: true })
  sku!: string | null;

  @ApiProperty({ description: "How many of this variant the design contains" })
  quantity!: number;

  @ApiProperty({ description: "Live price (minor units)" })
  unitPriceMinor!: number;

  @ApiProperty()
  lineTotalMinor!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ description: "Live stock" })
  stock!: number;

  @ApiProperty({ enum: BOM_STATUSES })
  status!: (typeof BOM_STATUSES)[number];

  @ApiProperty({ type: String, nullable: true })
  vendorId!: string | null;
}

export class BomVendorDto {
  @ApiProperty()
  vendorId!: string;

  @ApiProperty()
  vendorName!: string;

  @ApiProperty()
  itemCount!: number;

  @ApiProperty()
  subtotalMinor!: number;
}

export class BomDto {
  @ApiProperty({ type: BomLineDto, isArray: true })
  lines!: BomLineDto[];

  @ApiProperty({ type: BomVendorDto, isArray: true, description: "Per-vendor breakdown" })
  vendors!: BomVendorDto[];

  @ApiProperty({ description: "Items placed in the design" })
  itemCount!: number;

  @ApiProperty({ description: "Sum of buyable lines (live prices)" })
  subtotalMinor!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ description: "True when every item can be bought in the placed quantity" })
  allAvailable!: boolean;
}

export class ShareDto {
  @ApiProperty({ description: "Read-only token; the web page is /s/{token}" })
  token!: string;
}

export class SharedDesignDto {
  @ApiProperty()
  designName!: string;

  @ApiProperty()
  homeName!: string;

  @ApiProperty({ type: "object", additionalProperties: true, description: SCENE_DOC })
  scene!: Record<string, unknown>;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

// ---------------------------------------------------------------------------
// Design history (Sprint 13)
// ---------------------------------------------------------------------------

export const VERSION_REASONS = [
  "created",
  "autosave",
  "before_restore",
  "restore",
  "ai_accept",
] as const;

export class DesignVersionDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ description: "The design revision this snapshot holds" })
  revision!: number;

  @ApiProperty({ enum: VERSION_REASONS })
  reason!: (typeof VERSION_REASONS)[number];

  @ApiProperty()
  itemCount!: number;

  @ApiProperty({ format: "date-time", description: "When this snapshot started" })
  createdAt!: string;

  @ApiProperty({ format: "date-time", description: "Last change it holds (autosaves merge)" })
  updatedAt!: string;
}

export class DesignVersionDetailDto extends DesignVersionDto {
  @ApiProperty({ type: "object", additionalProperties: true, description: SCENE_DOC })
  scene!: Record<string, unknown>;
}

export class RestoreVersionDto {
  @ApiProperty({ description: "The design's current revision; 409 if it changed meanwhile" })
  @IsInt()
  @Min(1)
  baseRevision!: number;
}
