import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

export class RecItemDto {
  @ApiProperty() variantId!: string;
  @ApiProperty() productId!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() titleEn!: string;
  @ApiProperty() titleAr!: string;
  @ApiProperty({ type: String, nullable: true }) kind!: string | null;
  @ApiProperty() priceMinor!: number;
  @ApiProperty() currency!: string;
  @ApiProperty() widthMm!: number;
  @ApiProperty() depthMm!: number;
  @ApiProperty() heightMm!: number;
  @ApiProperty({ description: "0–1, higher is more alike" }) similarity!: number;
  @ApiPropertyOptional({ type: [Number], description: "fits-here: where to put it [x, y, z] mm" })
  pos?: [number, number, number];
  @ApiPropertyOptional({ description: "fits-here: rotation (degrees)" })
  rotY?: number;
}

export class LookGroupDto {
  @ApiProperty() kind!: string;
  @ApiProperty({ type: RecItemDto, isArray: true }) items!: RecItemDto[];
}

export class CompleteLookDto {
  @ApiProperty() @IsString() @Matches(/^[0-9a-f-]{36}$/i) designId!: string;
  @ApiProperty() @IsString() @Length(1, 64) roomId!: string;
}

export class AreaDto {
  @ApiProperty() @IsInt() @Min(-100_000) @Max(100_000) x0!: number;
  @ApiProperty() @IsInt() @Min(-100_000) @Max(100_000) z0!: number;
  @ApiProperty() @IsInt() @Min(-100_000) @Max(100_000) x1!: number;
  @ApiProperty() @IsInt() @Min(-100_000) @Max(100_000) z1!: number;
}

export class FitsHereDto {
  @ApiProperty() @IsString() @Matches(/^[0-9a-f-]{36}$/i) designId!: string;
  @ApiProperty({ type: AreaDto, description: "Free area on the plan (mm)" })
  @ValidateNested()
  @Type(() => AreaDto)
  area!: AreaDto;
  @ApiPropertyOptional({ description: "Only this kind (e.g. armchair)" })
  @IsOptional()
  @IsString()
  @Length(1, 30)
  kind?: string;
}
