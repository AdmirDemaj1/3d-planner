import createClient, { type ClientOptions } from "openapi-fetch";
import type { components, paths } from "./schema.js";

export type { components, paths };
export type ApiErrorResponse = components["schemas"]["ErrorResponse"];

/**
 * Creates a typed HomeCraft API client. Request/response types come from the generated
 * OpenAPI schema — regenerate with `pnpm openapi` at the repo root after changing the API.
 */
export function createApiClient(baseUrl: string, options: Omit<ClientOptions, "baseUrl"> = {}) {
  return createClient<paths>({ ...options, baseUrl });
}

export type ApiClient = ReturnType<typeof createApiClient>;
