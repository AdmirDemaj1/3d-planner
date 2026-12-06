import { BadRequestException, ValidationPipe, type ValidationError } from "@nestjs/common";
import { ErrorCode } from "./error-response.js";

interface FieldError {
  field: string;
  errors: string[];
}

function flatten(errors: ValidationError[], parent = ""): FieldError[] {
  return errors.flatMap((e) => {
    const field = parent ? `${parent}.${e.property}` : e.property;
    const own = e.constraints ? [{ field, errors: Object.values(e.constraints) }] : [];
    return [...own, ...flatten(e.children ?? [], field)];
  });
}

/** Global pipe: strips unknown fields, rejects extra ones, converts types, returns VALIDATION_FAILED. */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) =>
      new BadRequestException({
        code: ErrorCode.VALIDATION_FAILED,
        message: "Request validation failed",
        details: flatten(errors),
      }),
  });
}
