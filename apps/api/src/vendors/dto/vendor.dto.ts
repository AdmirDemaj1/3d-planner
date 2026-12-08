import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsDateString,
  IsEmail,
  IsIn,
  IsISO31661Alpha2,
  IsInt,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import {
  LOCALES,
  type Locale,
  VENDOR_ROLES,
  VENDOR_STATUSES,
  type VendorRoleValue,
  type VendorStatusValue,
} from "../../users/users.dto.js";
import { normalizeEmailInput } from "../../auth/dto/auth.dto.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
const upper = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().toUpperCase() : value;
const emptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/** Text fields of the multipart vendor application (the licence file is the `tradeLicence` part). */
export class CreateVendorApplicationDto {
  @ApiProperty({ example: "Desert Oak Furniture LLC" })
  @Transform(trim)
  @IsString()
  @Length(2, 200)
  legalName!: string;

  @ApiPropertyOptional({ example: "Desert Oak" })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tradeName?: string;

  @ApiProperty({ example: "AE", description: "ISO 3166-1 alpha-2 country of registration" })
  @Transform(upper)
  @IsISO31661Alpha2()
  country!: string;

  @ApiProperty({ example: "CN-1234567" })
  @Transform(trim)
  @IsString()
  @Length(1, 64)
  tradeLicenceNumber!: string;

  @ApiPropertyOptional({ example: "2027-06-30", description: "ISO date (YYYY-MM-DD)" })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsDateString({ strict: true })
  tradeLicenceExpiry?: string;

  @ApiProperty({
    example: "AE",
    description: "ISO 3166-1 alpha-2 country where payouts are received",
  })
  @Transform(upper)
  @IsISO31661Alpha2()
  payoutCountry!: string;

  @ApiProperty({ example: "+971501234567", description: "International format" })
  @Transform(trim)
  @IsPhoneNumber()
  contactPhone!: string;
}

export class VendorApplicantDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;
}

export class VendorDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  legalName!: string;

  @ApiProperty({ type: String, nullable: true })
  tradeName!: string | null;

  @ApiProperty()
  country!: string;

  @ApiProperty()
  tradeLicenceNumber!: string;

  @ApiProperty({ type: String, nullable: true, description: "ISO date" })
  tradeLicenceExpiry!: string | null;

  @ApiProperty()
  payoutCountry!: string;

  @ApiProperty()
  contactPhone!: string;

  @ApiProperty({ enum: VENDOR_STATUSES })
  status!: VendorStatusValue;

  @ApiProperty({ type: String, nullable: true })
  rejectionReason!: string | null;

  @ApiProperty({ type: String, nullable: true, format: "date-time" })
  reviewedAt!: string | null;

  @ApiProperty({ format: "date-time" })
  createdAt!: string;

  @ApiProperty({
    type: VendorApplicantDto,
    nullable: true,
    description: "The vendor admin who applied",
  })
  applicant!: VendorApplicantDto | null;
}

export class VendorListDto {
  @ApiProperty({ type: VendorDto, isArray: true })
  items!: VendorDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;
}

export class ListVendorsQueryDto {
  @ApiPropertyOptional({ enum: VENDOR_STATUSES })
  @IsOptional()
  @IsIn(VENDOR_STATUSES)
  status?: VendorStatusValue;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class VendorDecisionDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: "Shown to the vendor" })
  @Transform(trim)
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class VendorPortalDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  legalName!: string;

  @ApiProperty({ type: String, nullable: true })
  tradeName!: string | null;

  @ApiProperty()
  country!: string;

  @ApiProperty({ enum: VENDOR_STATUSES })
  status!: VendorStatusValue;

  @ApiProperty({ enum: VENDOR_ROLES })
  myRole!: VendorRoleValue;
}

export class VendorMemberDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty()
  email!: string;

  @ApiProperty({ enum: VENDOR_ROLES })
  role!: VendorRoleValue;

  @ApiProperty({ format: "date-time" })
  joinedAt!: string;
}

export class CreateInvitationDto {
  @ApiProperty()
  @Transform(normalizeEmailInput)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ enum: VENDOR_ROLES })
  @IsIn(VENDOR_ROLES)
  role!: VendorRoleValue;

  @ApiPropertyOptional({ enum: LOCALES, description: "Language of the invitation email" })
  @IsOptional()
  @IsIn(LOCALES)
  locale?: Locale;
}

export class InvitationDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ enum: VENDOR_ROLES })
  role!: VendorRoleValue;

  @ApiProperty({ format: "date-time" })
  expiresAt!: string;

  @ApiProperty({ format: "date-time" })
  createdAt!: string;
}

export class AcceptInvitationDto {
  @ApiProperty()
  @IsString()
  @Length(20, 200)
  token!: string;
}

export class AuditLogEntryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  actorId!: string | null;

  @ApiProperty()
  action!: string;

  @ApiProperty()
  entityType!: string;

  @ApiProperty({ type: String, nullable: true })
  entityId!: string | null;

  @ApiProperty({ type: Object, nullable: true })
  metadata!: unknown;

  @ApiProperty({ format: "date-time" })
  createdAt!: string;
}
