import { Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser, Role } from "../auth/roles.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { type Locale, type MeDto, LOCALES, type UpdateMeDto } from "./users.dto.js";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function asLocale(value: string | null | undefined): Locale {
  return LOCALES.includes(value as Locale) ? (value as Locale) : "en";
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Loads a user with their vendor membership and computes effective roles.
   * Vendor roles apply only while the vendor is approved.
   */
  async loadProfile(userId: string): Promise<{ me: MeDto; principal: AuthUser }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { vendorMembership: { include: { vendor: true } } },
    });
    if (!user) throw new NotFoundException("User not found");

    const roles: Role[] = [...user.roles];
    const membership = user.vendorMembership;
    const activeVendor = membership && membership.vendor.status === "approved" ? membership : null;
    if (activeVendor) roles.push(activeVendor.role);

    const me: MeDto = {
      id: user.id,
      email: user.email,
      name: user.name,
      locale: asLocale(user.locale),
      roles,
      hasPassword: user.passwordHash !== null,
      vendor: membership
        ? {
            id: membership.vendor.id,
            legalName: membership.vendor.legalName,
            tradeName: membership.vendor.tradeName,
            status: membership.vendor.status,
            role: membership.role,
            rejectionReason: membership.vendor.rejectionReason,
          }
        : null,
    };
    return { me, principal: { id: user.id, roles, vendorId: activeVendor?.vendorId ?? null } };
  }

  async updateMe(userId: string, dto: UpdateMeDto): Promise<MeDto> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.locale !== undefined ? { locale: dto.locale } : {}),
      },
    });
    return (await this.loadProfile(userId)).me;
  }
}
