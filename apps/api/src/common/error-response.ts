import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/** Stable machine-readable error codes. Extend as modules are added. */
export const ErrorCode = {
  BAD_REQUEST: "BAD_REQUEST",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  OUT_OF_STOCK: "OUT_OF_STOCK",
  PRICE_CHANGED: "PRICE_CHANGED",
  CART_EMPTY: "CART_EMPTY",
  REVISION_CONFLICT: "REVISION_CONFLICT",
  SCENE_INVALID: "SCENE_INVALID",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  UNSUPPORTED_MEDIA_TYPE: "UNSUPPORTED_MEDIA_TYPE",
  RATE_LIMITED: "RATE_LIMITED",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
  INTERNAL: "INTERNAL",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export class ErrorBody {
  @ApiProperty({ enum: Object.values(ErrorCode), example: "NOT_FOUND" })
  code!: ErrorCode;

  @ApiProperty({ example: "Cannot GET /v1/nope" })
  message!: string;

  @ApiPropertyOptional({ description: "Per-field details, e.g. validation failures", type: Object })
  details?: unknown;

  @ApiProperty({ example: "0f8fad5b-d9cb-469f-a165-70867728950e" })
  requestId!: string;
}

/** The single error envelope every endpoint returns. */
export class ErrorResponse {
  @ApiProperty({ example: 404 })
  statusCode!: number;

  @ApiProperty({ type: ErrorBody })
  error!: ErrorBody;
}
