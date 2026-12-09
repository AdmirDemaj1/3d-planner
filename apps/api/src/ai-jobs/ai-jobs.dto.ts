import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from "class-validator";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export const AI_JOB_TYPES = ["plan_recognition", "room_reconstruction", "design", "chat"] as const;
export const AI_JOB_STATUSES = ["queued", "running", "succeeded", "failed"] as const;

export class AiJobErrorDto {
  @ApiProperty({ example: "UNREADABLE_IMAGE" })
  code!: string;

  @ApiProperty()
  message!: string;
}

export class AiJobDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: AI_JOB_TYPES })
  type!: (typeof AI_JOB_TYPES)[number];

  @ApiProperty({ enum: AI_JOB_STATUSES })
  status!: (typeof AI_JOB_STATUSES)[number];

  @ApiProperty({ minimum: 0, maximum: 1 })
  progress!: number;

  @ApiProperty({ type: String, nullable: true, example: "walls" })
  stage!: string | null;

  @ApiProperty({ type: String, nullable: true })
  inputName!: string | null;

  @ApiProperty({ type: AiJobErrorDto, nullable: true })
  error!: AiJobErrorDto | null;

  @ApiProperty({
    type: "object",
    additionalProperties: true,
    nullable: true,
    description:
      "Plan recognition: walls, openings, rooms (pixels of the processed image at " +
      "/v1/ai-jobs/{id}/image), dimensions read, proposed scale and warnings.",
  })
  result!: Record<string, unknown> | null;

  @ApiProperty({ type: String, nullable: true, description: "Home created from this result" })
  acceptedHomeId!: string | null;

  @ApiProperty({ format: "date-time" })
  createdAt!: string;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

export class AcceptPlanDto {
  @ApiProperty({ example: "Our apartment" })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name!: string;

  @ApiProperty({ description: "Millimetres per pixel of the processed image", example: 10 })
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0.5)
  @Max(200)
  mmPerPx!: number;

  @ApiProperty({ enum: ["dimension_text", "user_line"] })
  @IsIn(["dimension_text", "user_line"])
  calibrationSource!: "dimension_text" | "user_line";

  @ApiPropertyOptional({ description: "Known length of the user's calibration line (mm)" })
  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(100_000)
  referenceMm?: number;

  @ApiPropertyOptional({ description: "Ceiling height in mm (2700 when omitted)" })
  @IsOptional()
  @IsInt()
  @Min(2000)
  @Max(6000)
  ceilingHeight?: number;

  @ApiPropertyOptional({ type: [String], description: "Recognised walls the user removed" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2000)
  @IsString({ each: true })
  @Length(1, 64, { each: true })
  excludeWallIds?: string[];
}
