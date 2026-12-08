import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsEmail, IsIn, IsOptional, IsString, Length, MaxLength } from "class-validator";
import { LOCALES, type Locale, MeDto } from "../../users/users.dto.js";

/** Trims and lower-cases emails before validation, so " Sara@Example.com " is accepted. */
export const normalizeEmailInput = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().toLowerCase() : value;

/** Password policy: 10–128 characters. Length beats composition rules (NIST SP 800-63B). */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export class RegisterDto {
  @ApiProperty({ example: "sara@example.com" })
  @Transform(normalizeEmailInput)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ minLength: PASSWORD_MIN, maxLength: PASSWORD_MAX })
  @IsString()
  @Length(PASSWORD_MIN, PASSWORD_MAX)
  password!: string;

  @ApiProperty({ example: "Sara Ahmed" })
  @IsString()
  @Length(1, 100)
  name!: string;

  @ApiPropertyOptional({ enum: LOCALES })
  @IsOptional()
  @IsIn(LOCALES)
  locale?: Locale;
}

export class LoginDto {
  @ApiProperty()
  @Transform(normalizeEmailInput)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty()
  @IsString()
  @Length(1, PASSWORD_MAX)
  password!: string;
}

export class ForgotPasswordDto {
  @ApiProperty()
  @Transform(normalizeEmailInput)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiPropertyOptional({ enum: LOCALES, description: "Language of the email" })
  @IsOptional()
  @IsIn(LOCALES)
  locale?: Locale;
}

export class ResetPasswordDto {
  @ApiProperty({ description: "Token from the reset email" })
  @IsString()
  @Length(20, 200)
  token!: string;

  @ApiProperty({ minLength: PASSWORD_MIN, maxLength: PASSWORD_MAX })
  @IsString()
  @Length(PASSWORD_MIN, PASSWORD_MAX)
  password!: string;
}

export class OAuthSignInDto {
  @ApiProperty({
    description: "ID token (JWT) returned by Google Identity Services or Sign in with Apple",
  })
  @IsString()
  @Length(20, 8192)
  idToken!: string;

  @ApiPropertyOptional({
    description: "Apple only sends the name on first sign-in, from the client",
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;

  @ApiPropertyOptional({ enum: LOCALES })
  @IsOptional()
  @IsIn(LOCALES)
  locale?: Locale;
}

export class AuthResponseDto {
  @ApiProperty({ description: "Short-lived JWT. Send as `Authorization: Bearer <token>`." })
  accessToken!: string;

  @ApiProperty({ description: "Seconds until the access token expires", example: 900 })
  expiresIn!: number;

  @ApiProperty({ type: MeDto })
  user!: MeDto;
}

export class OAuthProviderConfigDto {
  @ApiProperty()
  clientId!: string;
}

export class AuthProvidersDto {
  @ApiProperty({ type: OAuthProviderConfigDto, nullable: true })
  google!: OAuthProviderConfigDto | null;

  @ApiProperty({ type: OAuthProviderConfigDto, nullable: true })
  apple!: OAuthProviderConfigDto | null;
}
