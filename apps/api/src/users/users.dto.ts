import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, Length } from "class-validator";
import { ROLES, type Role } from "../auth/roles.js";

export const LOCALES = ["en", "ar"] as const;
export type Locale = (typeof LOCALES)[number];

export const VENDOR_STATUSES = ["pending", "approved", "rejected", "suspended"] as const;
export type VendorStatusValue = (typeof VENDOR_STATUSES)[number];
export const VENDOR_ROLES = ["vendor_admin", "vendor_staff"] as const;
export type VendorRoleValue = (typeof VENDOR_ROLES)[number];

export class MyVendorDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  legalName!: string;

  @ApiProperty({ type: String, nullable: true })
  tradeName!: string | null;

  @ApiProperty({ enum: VENDOR_STATUSES })
  status!: VendorStatusValue;

  @ApiProperty({ enum: VENDOR_ROLES, description: "Your role in this vendor" })
  role!: VendorRoleValue;

  @ApiProperty({ type: String, nullable: true })
  rejectionReason!: string | null;
}

export class MeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({ enum: LOCALES })
  locale!: Locale;

  @ApiProperty({ enum: ROLES, isArray: true, description: "Effective roles" })
  roles!: Role[];

  @ApiProperty({ type: Boolean, description: "False for accounts created through OAuth only" })
  hasPassword!: boolean;

  @ApiProperty({
    type: MyVendorDto,
    nullable: true,
    description: "Vendor you belong to or applied for",
  })
  vendor!: MyVendorDto | null;
}

export class UpdateMeDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;

  @ApiPropertyOptional({ enum: LOCALES })
  @IsOptional()
  @IsIn(LOCALES)
  locale?: Locale;
}
