import { ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuditService } from "../audit/audit.service.js";
import { type Env, primaryWebOrigin } from "../config/env.js";
import { MailService } from "../notifications/mail.service.js";
import { asMailLocale, templates } from "../notifications/templates.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type { Locale } from "../users/users.dto.js";
import { UsersService, normalizeEmail } from "../users/users.service.js";
import type {
  AuthResponseDto,
  ForgotPasswordDto,
  LoginDto,
  OAuthSignInDto,
  RegisterDto,
  ResetPasswordDto,
} from "./dto/auth.dto.js";
import { type OAuthProviderName, OAuthService } from "./oauth.service.js";
import { PasswordService } from "./password.service.js";
import { type IssuedRefreshToken, TokenService, randomToken, sha256 } from "./token.service.js";

export interface Session {
  response: AuthResponseDto;
  refresh: IssuedRefreshToken;
}

@Injectable()
export class AuthService {
  private readonly resetTtlMinutes: number;
  private readonly webOrigin: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly oauth: OAuthService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {
    this.resetTtlMinutes = config.get("PASSWORD_RESET_TTL_MINUTES", { infer: true });
    this.webOrigin = primaryWebOrigin({ WEB_ORIGIN: config.get("WEB_ORIGIN", { infer: true }) });
  }

  /** Builds a session: fresh access token + profile. Reuses `refresh` when rotating. */
  private async session(userId: string, refresh?: IssuedRefreshToken): Promise<Session> {
    const { me, principal } = await this.users.loadProfile(userId);
    const accessToken = await this.tokens.signAccessToken(principal);
    return {
      response: { accessToken, expiresIn: this.tokens.accessTokenTtlSeconds, user: me },
      refresh: refresh ?? (await this.tokens.issueRefreshToken(userId)),
    };
  }

  async register(dto: RegisterDto): Promise<Session> {
    const email = normalizeEmail(dto.email);
    const existing = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) throw new ConflictException("An account with this email already exists");

    const user = await this.prisma.user.create({
      data: {
        email,
        name: dto.name.trim(),
        locale: dto.locale ?? "en",
        passwordHash: await this.passwords.hash(dto.password),
      },
    });
    await this.audit.record({
      actorId: user.id,
      action: "auth.registered",
      entityType: "user",
      entityId: user.id,
    });
    return this.session(user.id);
  }

  async login(dto: LoginDto): Promise<Session> {
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(dto.email) } });
    const ok = await this.passwords.verify(user?.passwordHash ?? null, dto.password);
    if (!user || !ok) {
      if (user) {
        await this.audit.record({
          actorId: null,
          action: "auth.sign_in_failed",
          entityType: "user",
          entityId: user.id,
        });
      }
      throw new UnauthorizedException("Email or password is incorrect");
    }
    await this.audit.record({
      actorId: user.id,
      action: "auth.signed_in",
      entityType: "user",
      entityId: user.id,
    });
    return this.session(user.id);
  }

  async refresh(refreshToken: string): Promise<Session> {
    const { userId, refresh } = await this.tokens.rotateRefreshToken(refreshToken);
    return this.session(userId, refresh);
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    const userId = await this.tokens.revokeByToken(refreshToken);
    if (userId) {
      await this.audit.record({
        actorId: userId,
        action: "auth.signed_out",
        entityType: "user",
        entityId: userId,
      });
    }
  }

  /** Always succeeds from the caller's point of view, so it cannot be used to find accounts. */
  async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(dto.email) } });
    if (!user) return;

    const token = randomToken();
    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + this.resetTtlMinutes * 60_000),
      },
    });
    const locale = asMailLocale(dto.locale ?? user.locale);
    const link = `${this.webOrigin}/${locale}/reset-password?token=${encodeURIComponent(token)}`;
    await this.mail.send(user.email, templates.passwordReset(locale, link, this.resetTtlMinutes));
    await this.audit.record({
      actorId: user.id,
      action: "auth.password_reset_requested",
      entityType: "user",
      entityId: user.id,
    });
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const now = new Date();
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: sha256(dto.token) },
    });
    if (!record || record.usedAt || record.expiresAt <= now) {
      throw new UnauthorizedException("This reset link is invalid or has expired");
    }
    const passwordHash = await this.passwords.hash(dto.password);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: now },
      });
      if (claimed.count === 0)
        throw new UnauthorizedException("This reset link has already been used");
      // Invalidate every other outstanding reset link for this user.
      await tx.passwordResetToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
    });
    await this.tokens.revokeAllForUser(record.userId);
    await this.audit.record({
      actorId: record.userId,
      action: "auth.password_reset",
      entityType: "user",
      entityId: record.userId,
    });
  }

  async oauthSignIn(provider: OAuthProviderName, dto: OAuthSignInDto): Promise<Session> {
    const identity = await this.oauth.verify(provider, dto.idToken);
    const email = normalizeEmail(identity.email);

    const linked = await this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: { provider, providerAccountId: identity.providerAccountId },
      },
    });
    if (linked) return this.session(linked.userId);

    // The provider verified the email, so it is safe to link to an existing account with it.
    const user =
      (await this.prisma.user.findUnique({ where: { email } })) ??
      (await this.prisma.user.create({
        data: {
          email,
          name: dto.name?.trim() ?? null,
          locale: (dto.locale ?? "en") satisfies Locale,
          emailVerifiedAt: new Date(),
        },
      }));
    await this.prisma.oAuthAccount.create({
      data: { provider, providerAccountId: identity.providerAccountId, userId: user.id },
    });
    await this.audit.record({
      actorId: user.id,
      action: "auth.oauth_linked",
      entityType: "user",
      entityId: user.id,
      metadata: { provider },
    });
    return this.session(user.id);
  }
}
