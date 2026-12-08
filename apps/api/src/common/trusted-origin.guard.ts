import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request } from "express";
import type { Env } from "../config/env.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence in depth for cookie-identified endpoints (guest cart): state-changing requests that
 * carry an Origin header must come from one of our web origins. SameSite=Lax cookies already block
 * most cross-site requests; this also covers same-site subdomains we do not control.
 */
@Injectable()
export class TrustedOriginGuard implements CanActivate {
  private readonly allowed: Set<string>;

  constructor(config: ConfigService<Env, true>) {
    this.allowed = new Set(
      config
        .get("WEB_ORIGIN", { infer: true })
        .split(",")
        .map((o) => o.trim().replace(/\/$/, "")),
    );
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method)) return true;
    const origin = req.header("origin");
    if (origin && !this.allowed.has(origin)) throw new ForbiddenException("Untrusted origin");
    return true;
  }
}
