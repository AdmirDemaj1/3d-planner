import {
  type ExecutionContext,
  SetMetadata,
  UnauthorizedException,
  applyDecorators,
  createParamDecorator,
} from "@nestjs/common";
import { ApiBearerAuth, ApiForbiddenResponse, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { Request } from "express";
import { ErrorResponse } from "../common/error-response.js";
import type { AuthUser, Role } from "./roles.js";

export const IS_PUBLIC_KEY = "auth:isPublic";
export const ROLES_KEY = "auth:roles";

/** Skips authentication for a route or controller. Everything else requires a valid access token. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Requires at least one of the roles (role implications apply: vendor_admin ⊇ vendor_staff).
 * Authenticated users without the role get 403; anonymous users get 401.
 */
export const Roles = (...roles: Role[]) =>
  applyDecorators(
    SetMetadata(ROLES_KEY, roles),
    ApiBearerAuth(),
    ApiUnauthorizedResponse({ type: ErrorResponse }),
    ApiForbiddenResponse({ type: ErrorResponse }),
  );

/** Marks a route as requiring any signed-in user (documentation only; auth is on by default). */
export const Authenticated = () =>
  applyDecorators(ApiBearerAuth(), ApiUnauthorizedResponse({ type: ErrorResponse }));

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express request augmentation requires the namespace form
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/** Injects the authenticated user. Throws 401 if used on a public route without a user. */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const user = ctx.switchToHttp().getRequest<Request>().user;
  if (!user) throw new UnauthorizedException("Sign in required");
  return user;
});
