import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SignJWT, jwtVerify } from "jose";
import { AuditService } from "../audit/audit.service.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { type AuthUser, ROLES, type Role } from "./roles.js";

const ISSUER = "homecraft-api";
const AUDIENCE = "homecraft";
/**
 * Rotation overlap: a rotated token presented again within this window gets a fresh token in the
 * same family. This covers benign races (two tabs, or a reload that aborted the response carrying
 * the new cookie). Later reuse is treated as theft and revokes the family.
 */
const REUSE_GRACE_MS = 30_000;

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** 256-bit random token, URL-safe. */
export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

@Injectable()
export class TokenService {
  private readonly secret: Uint8Array;
  private readonly accessTtl: number;
  private readonly refreshTtlMs: number;

  constructor(
    config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {
    this.secret = new TextEncoder().encode(config.get("JWT_ACCESS_SECRET", { infer: true }));
    this.accessTtl = config.get("ACCESS_TOKEN_TTL_SECONDS", { infer: true });
    this.refreshTtlMs = config.get("REFRESH_TOKEN_TTL_DAYS", { infer: true }) * 86_400_000;
  }

  get accessTokenTtlSeconds(): number {
    return this.accessTtl;
  }

  // --- Access tokens (stateless JWT, short-lived) ---

  signAccessToken(user: AuthUser): Promise<string> {
    return new SignJWT({ roles: user.roles, vid: user.vendorId })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.accessTtl}s`)
      .sign(this.secret);
  }

  async verifyAccessToken(token: string): Promise<AuthUser> {
    const { payload } = await jwtVerify(token, this.secret, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["HS256"],
    });
    const roles = Array.isArray(payload["roles"])
      ? (payload["roles"] as unknown[]).filter((r): r is Role => ROLES.includes(r as Role))
      : [];
    if (!payload.sub) throw new Error("Token has no subject");
    const vid = payload["vid"];
    return { id: payload.sub, roles, vendorId: typeof vid === "string" ? vid : null };
  }

  // --- Refresh tokens (opaque, stored hashed, rotated on every use) ---

  async issueRefreshToken(
    userId: string,
    familyId: string = randomUUID(),
  ): Promise<IssuedRefreshToken> {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + this.refreshTtlMs);
    await this.prisma.refreshToken.create({
      data: { userId, familyId, tokenHash: sha256(token), expiresAt },
    });
    return { token, expiresAt };
  }

  /**
   * Exchanges a refresh token for a new one in the same family. Presenting an already-rotated
   * token (outside a short grace window) revokes the whole family: someone else has a copy.
   */
  async rotateRefreshToken(
    token: string,
  ): Promise<{ userId: string; refresh: IssuedRefreshToken }> {
    const now = new Date();
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(token) },
    });
    if (!existing || existing.revokedAt || existing.expiresAt <= now) {
      throw new UnauthorizedException("Session expired, please sign in again");
    }

    // Atomically claim the token so two concurrent requests cannot both rotate it.
    const claimed = await this.prisma.refreshToken.updateMany({
      where: { id: existing.id, usedAt: null, revokedAt: null },
      data: { usedAt: now },
    });

    if (claimed.count === 0) {
      // Someone rotated this token already; re-read to see when.
      const latest = await this.prisma.refreshToken.findUnique({ where: { id: existing.id } });
      const usedAt = latest?.usedAt;
      if (
        latest &&
        !latest.revokedAt &&
        usedAt &&
        now.getTime() - usedAt.getTime() <= REUSE_GRACE_MS
      ) {
        const refresh = await this.issueRefreshToken(existing.userId, existing.familyId);
        return { userId: existing.userId, refresh };
      }
      await this.revokeFamily(existing.familyId);
      await this.audit.record({
        actorId: existing.userId,
        action: "auth.refresh_reuse_detected",
        entityType: "user",
        entityId: existing.userId,
      });
      throw new UnauthorizedException("Session expired, please sign in again");
    }

    const refresh = await this.issueRefreshToken(existing.userId, existing.familyId);
    return { userId: existing.userId, refresh };
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Revokes the family a token belongs to (sign out). Unknown tokens are ignored. */
  async revokeByToken(token: string): Promise<string | null> {
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(token) },
    });
    if (!existing) return null;
    await this.revokeFamily(existing.familyId);
    return existing.userId;
  }

  /** Signs the user out everywhere (e.g. after a password reset). */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
