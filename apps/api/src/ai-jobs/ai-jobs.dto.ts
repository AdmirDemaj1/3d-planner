import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsObject,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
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

export const ROOM_TYPES = [
  "living",
  "bedroom",
  "kids",
  "kitchen",
  "dining",
  "bathroom",
  "office",
  "hallway",
  "balcony",
  "storage",
  "laundry",
  "outdoor",
  "other",
] as const;

export class AcceptRoomDto {
  @ApiProperty({ example: "Our bedroom" })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name!: string;

  @ApiProperty({ enum: ROOM_TYPES })
  @IsIn(ROOM_TYPES)
  roomType!: (typeof ROOM_TYPES)[number];

  @ApiProperty({
    description:
      "Per photo: `photo` index (photo k shows wall k), floor corners tapped left to right " +
      "(pixels of /v1/ai-jobs/{id}/photos/{photo}), optional `ceiling` {corner, point}",
    type: "array",
    items: { type: "object", additionalProperties: true },
  })
  @IsArray()
  @ArrayMaxSize(6)
  taps!: unknown[];

  @ApiProperty({
    description: '{kind:"wall_length", mm, wall} or {kind:"ceiling_height", mm}',
    type: "object",
    additionalProperties: true,
  })
  @IsObject()
  measurement!: Record<string, unknown>;

  @ApiPropertyOptional({
    description: "Style profile as confirmed or edited by the user",
    type: "object",
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  style?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: "Furniture to keep: {name, widthMm, depthMm, heightMm}; also saved to My items",
    type: "array",
    items: { type: "object", additionalProperties: true },
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  keepItems?: unknown[];
}

export const DESIGN_TIERS = ["budget", "balanced", "premium"] as const;

export class CreateDesignJobDto {
  @ApiProperty({ description: "The design to furnish (the shopper's own)" })
  @IsString()
  @Matches(/^[0-9a-f-]{36}$/i)
  designId!: string;

  @ApiProperty({ description: "Room id inside the design's scene", example: "r1" })
  @IsString()
  @Length(1, 64)
  roomId!: string;

  @ApiPropertyOptional({ enum: ROOM_TYPES, description: "Room use; defaults to the room's type" })
  @IsOptional()
  @IsIn(ROOM_TYPES)
  roomUse?: (typeof ROOM_TYPES)[number];

  @ApiPropertyOptional({ type: [String], example: ["scandinavian"] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsString({ each: true })
  @Length(1, 30, { each: true })
  styles?: string[];

  @ApiPropertyOptional({ type: [String], example: ["oak", "white"] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @Length(1, 30, { each: true })
  colours?: string[];

  @ApiPropertyOptional({ type: [String], description: "Pieces the shopper wants (e.g. desk)" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @Length(1, 30, { each: true })
  mustHaves?: string[];

  @ApiPropertyOptional({ type: [String], description: "Pieces to leave out (e.g. rug)" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @Length(1, 30, { each: true })
  avoid?: string[];

  @ApiProperty({ description: "Minor units (fils)", example: 500000 })
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  budgetMinMinor!: number;

  @ApiProperty({ description: "Minor units (fils)", example: 1500000 })
  @IsInt()
  @Min(10_000)
  @Max(100_000_000)
  budgetMaxMinor!: number;

  @ApiPropertyOptional({ description: "Anything else, in the shopper's words" })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  notes?: string;
}

export class ChatMessageDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[0-9a-f-]{36}$/i)
  designId!: string;

  @ApiProperty({ example: "Replace the sofa with a cheaper grey one" })
  @IsString()
  @Length(1, 1000)
  message!: string;

  @ApiPropertyOptional({
    description: "Earlier turns: [{role: user|assistant, text}] (last 20)",
    type: "array",
    items: { type: "object", additionalProperties: true },
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  history?: unknown[];

  @ApiPropertyOptional({
    description: "{kind: item|room, id}",
    type: "object",
    additionalProperties: true,
    nullable: true,
  })
  @IsOptional()
  @IsObject()
  selection?: Record<string, unknown> | null;

  @ApiPropertyOptional({ description: "The shopper's budget (minor units), for advice" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  budgetMaxMinor?: number;
}

export class AcceptDesignDto {
  @ApiProperty({ enum: DESIGN_TIERS })
  @IsIn(DESIGN_TIERS)
  tier!: (typeof DESIGN_TIERS)[number];
}

export class AcceptedDesignDto {
  @ApiProperty()
  designId!: string;

  @ApiProperty()
  revision!: number;

  @ApiProperty({ description: "Items added to the design" })
  added!: number;
}
