import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import * as Sentry from "@sentry/nestjs";
import type { Request, Response } from "express";
import { ErrorCode, type ErrorResponse } from "./error-response.js";

const STATUS_TO_CODE: Record<number, ErrorCode> = {
  400: ErrorCode.BAD_REQUEST,
  401: ErrorCode.UNAUTHORIZED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  409: ErrorCode.CONFLICT,
  413: ErrorCode.PAYLOAD_TOO_LARGE,
  415: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
  429: ErrorCode.RATE_LIMITED,
  503: ErrorCode.SERVICE_UNAVAILABLE,
};

interface StructuredBody {
  code?: ErrorCode;
  message?: string | string[];
  details?: unknown;
}

/** Converts every thrown error into the ErrorResponse envelope. Never leaks stack traces. */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = req.requestId ?? "unknown";

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = ErrorCode.INTERNAL;
    let message = "Internal server error";
    let details: unknown;

    // Database constraint errors that slipped past validation (e.g. a duplicate SKU).
    const prismaCode = (exception as { name?: string; code?: string } | null)?.code;
    if (
      (exception as { name?: string } | null)?.name === "PrismaClientKnownRequestError" &&
      prismaCode
    ) {
      if (prismaCode === "P2002") {
        status = HttpStatus.CONFLICT;
        code = ErrorCode.CONFLICT;
        message = "A record with this value already exists";
      } else if (prismaCode === "P2025") {
        status = HttpStatus.NOT_FOUND;
        code = ErrorCode.NOT_FOUND;
        message = "Not found";
      }
    }

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_TO_CODE[status] ?? (status >= 500 ? ErrorCode.INTERNAL : ErrorCode.BAD_REQUEST);
      const body = exception.getResponse();
      if (typeof body === "string") {
        message = body;
      } else if (body && typeof body === "object") {
        const b = body as StructuredBody;
        if (b.code) code = b.code;
        if (Array.isArray(b.message)) {
          message = b.message.join("; ");
        } else if (b.message) {
          message = b.message;
        }
        details = b.details;
      }
    }

    if (status >= 500) {
      // Log the error type and request id only — no request bodies (may contain personal data).
      this.logger.error(
        `${req.method} ${req.path} -> ${status} [${requestId}]`,
        exception instanceof Error ? exception.stack : String(exception),
      );
      Sentry.captureException(exception);
    }

    const payload: ErrorResponse = {
      statusCode: status,
      error: { code, message, requestId, ...(details === undefined ? {} : { details }) },
    };
    res.status(status).json(payload);
  }
}
