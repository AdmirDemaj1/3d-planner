import { type components, createApiClient } from "@homecraft/api-client";

/** Base URL of the NestJS API. The browser talks only to this API (rule 3). */
export const API_URL = process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000";

export type Schemas = components["schemas"];
export type Me = Schemas["MeDto"];
export type Role = Me["roles"][number];
export type AuthResponse = Schemas["AuthResponseDto"];

/** Client for public, cookie-based endpoints (sign-in, sign-up, refresh). */
export const publicApi = createApiClient(API_URL, { credentials: "include" });

export interface FieldError {
  field: string;
  errors: string[];
}

/** A failed API call, reduced to what the UI needs to show a localised message. */
export interface ApiFailure {
  status: number;
  code: string | undefined;
  fields: FieldError[];
  /** The API's raw `details` (e.g. `{ available: 2 }` for OUT_OF_STOCK). */
  details: unknown;
}

/** Normalises openapi-fetch's `{ error, response }` (or a network error) into an ApiFailure. */
export function toFailure(error: unknown, response?: Response): ApiFailure {
  const body = (error ?? {}) as { error?: { code?: string; details?: unknown } };
  const details = body.error?.details;
  return {
    status: response?.status ?? 0,
    code: body.error?.code,
    fields:
      Array.isArray(details) && details.every((d) => typeof d?.field === "string")
        ? (details as FieldError[])
        : [],
    details,
  };
}

/** True when `failure` reports a validation problem on `field`. */
export function hasFieldError(failure: ApiFailure | null, field: string): boolean {
  return !!failure?.fields.some((f) => f.field === field);
}
