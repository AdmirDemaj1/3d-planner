import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { SkipThrottle, ThrottlerGuard } from "@nestjs/throttler";
import type { CookieOptions, Request, Response } from "express";
import { ErrorResponse } from "../common/error-response.js";
import type { Env } from "../config/env.js";
import { type Session, AuthService } from "./auth.service.js";
import { Public } from "./decorators.js";
import {
  AuthProvidersDto,
  AuthResponseDto,
  ForgotPasswordDto,
  LoginDto,
  OAuthSignInDto,
  RegisterDto,
  ResetPasswordDto,
} from "./dto/auth.dto.js";
import { type OAuthProviderName, OAuthService } from "./oauth.service.js";

export const REFRESH_COOKIE = "hc_rt";
const COOKIE_PATH = "/v1/auth";

enum ProviderParam {
  google = "google",
  apple = "apple",
}

@ApiTags("auth")
@Public()
@UseGuards(ThrottlerGuard)
@ApiTooManyRequestsResponse({ type: ErrorResponse })
@Controller("auth")
export class AuthController {
  private readonly secureCookies: boolean;
  private readonly allowedOrigins: Set<string>;

  constructor(
    config: ConfigService<Env, true>,
    private readonly auth: AuthService,
    private readonly oauth: OAuthService,
  ) {
    this.secureCookies = ["staging", "production"].includes(
      config.get("NODE_ENV", { infer: true }),
    );
    this.allowedOrigins = new Set(
      config
        .get("WEB_ORIGIN", { infer: true })
        .split(",")
        .map((o) => o.trim().replace(/\/$/, "")),
    );
  }

  private cookieOptions(expires?: Date): CookieOptions {
    return {
      httpOnly: true,
      secure: this.secureCookies,
      sameSite: "lax",
      path: COOKIE_PATH,
      ...(expires ? { expires } : {}),
    };
  }

  private send(res: Response, session: Session): AuthResponseDto {
    res.cookie(
      REFRESH_COOKIE,
      session.refresh.token,
      this.cookieOptions(session.refresh.expiresAt),
    );
    return session.response;
  }

  /** Cookie-authenticated endpoints only accept requests from our own web origins (CSRF defence). */
  private assertTrustedOrigin(req: Request): void {
    const origin = req.header("origin");
    if (origin && !this.allowedOrigins.has(origin)) {
      throw new ForbiddenException("Untrusted origin");
    }
  }

  private refreshCookie(req: Request): string | undefined {
    const value = (req.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }

  @Get("providers")
  @SkipThrottle()
  @ApiOperation({
    summary: "Which OAuth providers are enabled, with their public client ids",
    operationId: "getAuthProviders",
  })
  @ApiOkResponse({ type: AuthProvidersDto })
  providers(): AuthProvidersDto {
    const google = this.oauth.clientId("google");
    const apple = this.oauth.clientId("apple");
    return {
      google: google ? { clientId: google } : null,
      apple: apple ? { clientId: apple } : null,
    };
  }

  @Post("register")
  @ApiOperation({
    summary: "Create a shopper account with email and password",
    operationId: "register",
  })
  @ApiCreatedResponse({ type: AuthResponseDto, description: "Also sets the refresh-token cookie" })
  @ApiConflictResponse({ type: ErrorResponse })
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    return this.send(res, await this.auth.register(dto));
  }

  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Sign in with email and password", operationId: "login" })
  @ApiOkResponse({ type: AuthResponseDto, description: "Also sets the refresh-token cookie" })
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    return this.send(res, await this.auth.login(dto));
  }

  // Not rate limited: it runs on every page load, and refresh tokens are 256-bit random values.
  @Post("refresh")
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiOperation({
    summary: "Exchange the refresh-token cookie for a new access token (rotates the cookie)",
    operationId: "refreshSession",
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    this.assertTrustedOrigin(req);
    const token = this.refreshCookie(req);
    if (!token) throw new UnauthorizedException("Not signed in");
    // A failed refresh does not clear the cookie: when two refreshes race (two tabs), the loser's
    // response would otherwise delete the fresh cookie the winner just set. Logout clears it.
    return this.send(res, await this.auth.refresh(token));
  }

  @Post("logout")
  @SkipThrottle()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiOperation({
    summary: "Sign out this browser (revokes the refresh-token family)",
    operationId: "logout",
  })
  @ApiNoContentResponse()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    this.assertTrustedOrigin(req);
    await this.auth.logout(this.refreshCookie(req));
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
  }

  @Post("password/forgot")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: "Email a password reset link (always 202, whether or not the account exists)",
    operationId: "forgotPassword",
  })
  @ApiAcceptedResponse()
  async forgot(@Body() dto: ForgotPasswordDto): Promise<void> {
    await this.auth.forgotPassword(dto);
  }

  @Post("password/reset")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Set a new password with a reset token; signs out all sessions",
    operationId: "resetPassword",
  })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  async reset(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.auth.resetPassword(dto);
  }

  @Post("oauth/:provider")
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: "provider", enum: ProviderParam })
  @ApiOperation({ summary: "Sign in with a Google or Apple ID token", operationId: "oauthSignIn" })
  @ApiOkResponse({ type: AuthResponseDto, description: "Also sets the refresh-token cookie" })
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse, description: "Provider not enabled" })
  async oauthSignIn(
    @Param("provider", new ParseEnumPipe(ProviderParam)) provider: OAuthProviderName,
    @Body() dto: OAuthSignInDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    return this.send(res, await this.auth.oauthSignIn(provider, dto));
  }
}
