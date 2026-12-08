import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { IS_PUBLIC_KEY, ROLES_KEY } from "./decorators.js";
import { type Role, hasAnyRole } from "./roles.js";
import { TokenService } from "./token.service.js";

function bearerToken(req: Request): string | null {
  const header = req.header("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}

/** Global guard: every route needs a valid access token unless marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const token = bearerToken(req);

    if (token) {
      try {
        req.user = await this.tokens.verifyAccessToken(token);
      } catch {
        // An invalid token on a public route is ignored; on a protected route it is a 401.
        if (!isPublic) throw new UnauthorizedException("Invalid or expired access token");
      }
    }
    if (!isPublic && !req.user) throw new UnauthorizedException("Sign in required");
    return true;
  }
}

/** Global guard: enforces @Roles(). Runs after AuthGuard. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;
    const user = context.switchToHttp().getRequest<Request>().user;
    if (!user) throw new UnauthorizedException("Sign in required");
    if (!hasAnyRole(user.roles, required)) {
      throw new ForbiddenException("You do not have permission to do this");
    }
    return true;
  }
}
