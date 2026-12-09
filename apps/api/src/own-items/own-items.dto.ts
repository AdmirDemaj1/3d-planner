import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from "class-validator";
import { PLACEMENTS, type Placement } from "../catalog/dto/catalog.dto.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class OwnItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: "Our old bed" })
  name!: string;

  @ApiProperty({ description: "mm" })
  widthMm!: number;

  @ApiProperty({ description: "mm" })
  depthMm!: number;

  @ApiProperty({ description: "mm" })
  heightMm!: number;

  @ApiProperty({ enum: PLACEMENTS })
  placement!: Placement;

  @ApiProperty({ type: String, nullable: true, example: "#a0522d" })
  colour!: string | null;

  @ApiProperty({ type: String, nullable: true, description: "Path of the photo (owner only)" })
  photoUrl!: string | null;

  @ApiProperty({ format: "date-time" })
  createdAt!: string;
}

export class CreateOwnItemDto {
  @ApiProperty({ example: "Our old bed" })
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  name!: string;

  @ApiProperty({ description: "Width in mm", example: 1600 })
  @IsInt()
  @Min(10)
  @Max(20_000)
  widthMm!: number;

  @ApiProperty({ description: "Depth in mm", example: 2050 })
  @IsInt()
  @Min(10)
  @Max(20_000)
  depthMm!: number;

  @ApiProperty({ description: "Height in mm", example: 450 })
  @IsInt()
  @Min(1)
  @Max(10_000)
  heightMm!: number;

  @ApiPropertyOptional({ enum: PLACEMENTS, description: "floor when omitted" })
  @IsOptional()
  @IsIn(PLACEMENTS)
  placement?: Placement;

  @ApiPropertyOptional({ example: "#a0522d" })
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  colour?: string;
}

export class UpdateOwnItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(20_000)
  widthMm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(20_000)
  depthMm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  heightMm?: number;

  @ApiPropertyOptional({ enum: PLACEMENTS })
  @IsOptional()
  @IsIn(PLACEMENTS)
  placement?: Placement;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  colour?: string;
}
