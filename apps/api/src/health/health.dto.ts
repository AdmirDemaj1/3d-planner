import { ApiProperty } from "@nestjs/swagger";

export class LivenessDto {
  @ApiProperty({ example: "ok", enum: ["ok"] })
  status!: "ok";

  @ApiProperty({ example: "api" })
  service!: string;

  @ApiProperty({ example: "0.0.0-dev" })
  version!: string;

  @ApiProperty({ example: 12.5 })
  uptimeSeconds!: number;
}

export type DependencyState = "up" | "down";

export class DependencyCheckDto {
  @ApiProperty({ enum: ["up", "down"] })
  status!: DependencyState;

  @ApiProperty({ example: 3 })
  latencyMs!: number;
}

export class ReadinessChecksDto {
  @ApiProperty({ type: DependencyCheckDto })
  database!: DependencyCheckDto;

  @ApiProperty({ type: DependencyCheckDto })
  ai!: DependencyCheckDto;
}

export class ReadinessDto {
  @ApiProperty({ enum: ["ok", "degraded"] })
  status!: "ok" | "degraded";

  @ApiProperty({ type: ReadinessChecksDto })
  checks!: ReadinessChecksDto;
}
