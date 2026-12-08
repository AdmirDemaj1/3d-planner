import { randomUUID } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuditService } from "../audit/audit.service.js";
import type { AuthUser } from "../auth/roles.js";
import { randomToken, sha256 } from "../auth/token.service.js";
import { type Env, primaryWebOrigin } from "../config/env.js";
import type { Prisma, Vendor, VendorStatus } from "../generated/prisma/client.js";
import { MailService } from "../notifications/mail.service.js";
import { asMailLocale, templates } from "../notifications/templates.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { type StoredObject, StorageService } from "../storage/storage.service.js";
import { detectDocumentType } from "../storage/file-type.js";
import { normalizeEmail } from "../users/users.service.js";
import type {
  AuditLogEntryDto,
  CreateInvitationDto,
  CreateVendorApplicationDto,
  InvitationDto,
  ListVendorsQueryDto,
  VendorDto,
  VendorListDto,
  VendorMemberDto,
  VendorPortalDto,
} from "./dto/vendor.dto.js";

type VendorWithApplicant = Vendor & {
  members: { role: string; user: { id: string; email: string; name: string | null } }[];
};

/** Allowed status transitions for admin decisions. */
const TRANSITIONS: Record<
  "approve" | "reject" | "suspend",
  { from: VendorStatus[]; to: VendorStatus }
> = {
  approve: { from: ["pending", "suspended"], to: "approved" },
  reject: { from: ["pending"], to: "rejected" },
  suspend: { from: ["approved"], to: "suspended" },
};

function toVendorDto(v: VendorWithApplicant): VendorDto {
  const admin = v.members.find((m) => m.role === "vendor_admin") ?? null;
  return {
    id: v.id,
    legalName: v.legalName,
    tradeName: v.tradeName,
    country: v.country,
    tradeLicenceNumber: v.tradeLicenceNumber,
    tradeLicenceExpiry: v.tradeLicenceExpiry
      ? v.tradeLicenceExpiry.toISOString().slice(0, 10)
      : null,
    payoutCountry: v.payoutCountry,
    contactPhone: v.contactPhone,
    status: v.status,
    rejectionReason: v.rejectionReason,
    reviewedAt: v.reviewedAt?.toISOString() ?? null,
    createdAt: v.createdAt.toISOString(),
    applicant: admin ? { id: admin.user.id, email: admin.user.email, name: admin.user.name } : null,
  };
}

const withApplicant = {
  members: {
    orderBy: { createdAt: "asc" },
    select: { role: true, user: { select: { id: true, email: true, name: true } } },
  },
} satisfies Prisma.VendorInclude;

@Injectable()
export class VendorsService {
  private readonly webOrigin: string;
  private readonly invitationTtlMs: number;

  constructor(
    config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {
    this.webOrigin = primaryWebOrigin({ WEB_ORIGIN: config.get("WEB_ORIGIN", { infer: true }) });
    this.invitationTtlMs = config.get("VENDOR_INVITATION_TTL_DAYS", { infer: true }) * 86_400_000;
  }

  // ---------------------------------------------------------------------------
  // Application (any signed-in user)
  // ---------------------------------------------------------------------------

  async apply(user: AuthUser, dto: CreateVendorApplicationDto, file: Buffer): Promise<VendorDto> {
    const type = detectDocumentType(file);
    if (!type) {
      throw new UnsupportedMediaTypeException("The trade licence must be a PDF, PNG or JPEG file");
    }

    const existing = await this.prisma.vendorMember.findUnique({
      where: { userId: user.id },
      include: { vendor: { select: { status: true } } },
    });
    if (existing && existing.vendor.status !== "rejected") {
      throw new ConflictException(
        "You already belong to a vendor or have an application in review",
      );
    }

    // Upload first: an orphaned file is harmless, a vendor without its licence is not.
    const fileKey = `trade-licences/${user.id}/${randomUUID()}.${type.ext}`;
    await this.storage.put(fileKey, file, type.mime);

    const vendor = await this.prisma.$transaction(async (tx) => {
      if (existing) {
        // Re-applying after a rejection: the rejected vendor stays for the record, unlinked.
        await tx.vendorMember.delete({ where: { userId: user.id } });
      }
      const created = await tx.vendor.create({
        data: {
          legalName: dto.legalName,
          tradeName: dto.tradeName ?? null,
          country: dto.country,
          tradeLicenceNumber: dto.tradeLicenceNumber,
          tradeLicenceExpiry: dto.tradeLicenceExpiry ? new Date(dto.tradeLicenceExpiry) : null,
          tradeLicenceFileKey: fileKey,
          payoutCountry: dto.payoutCountry,
          contactPhone: dto.contactPhone,
          members: { create: { userId: user.id, role: "vendor_admin" } },
        },
        include: withApplicant,
      });
      await this.audit.record(
        { actorId: user.id, action: "vendor.applied", entityType: "vendor", entityId: created.id },
        tx,
      );
      return created;
    });
    return toVendorDto(vendor);
  }

  // ---------------------------------------------------------------------------
  // Admin review
  // ---------------------------------------------------------------------------

  async list(query: ListVendorsQueryDto): Promise<VendorListDto> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where = query.status ? { status: query.status } : {};
    const [items, total] = await Promise.all([
      this.prisma.vendor.findMany({
        where,
        include: withApplicant,
        // Oldest first: the review queue is first come, first served.
        orderBy: { createdAt: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.vendor.count({ where }),
    ]);
    return { items: items.map(toVendorDto), total, page, pageSize };
  }

  async get(id: string): Promise<VendorDto> {
    const vendor = await this.prisma.vendor.findUnique({ where: { id }, include: withApplicant });
    if (!vendor) throw new NotFoundException("Vendor not found");
    return toVendorDto(vendor);
  }

  async tradeLicence(id: string): Promise<StoredObject> {
    const vendor = await this.prisma.vendor.findUnique({
      where: { id },
      select: { tradeLicenceFileKey: true },
    });
    if (!vendor) throw new NotFoundException("Vendor not found");
    return this.storage.get(vendor.tradeLicenceFileKey);
  }

  async decide(
    adminId: string,
    id: string,
    decision: keyof typeof TRANSITIONS,
    reason?: string,
  ): Promise<VendorDto> {
    const { from, to } = TRANSITIONS[decision];
    const vendor = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.vendor.updateMany({
        where: { id, status: { in: from } },
        data: {
          status: to,
          rejectionReason: decision === "approve" ? null : (reason ?? null),
          reviewedById: adminId,
          reviewedAt: new Date(),
        },
      });
      if (updated.count === 0) {
        const current = await tx.vendor.findUnique({ where: { id }, select: { status: true } });
        if (!current) throw new NotFoundException("Vendor not found");
        throw new ConflictException(`A ${current.status} vendor cannot be ${to}`);
      }
      await tx.auditLog.create({
        data: {
          actorId: adminId,
          action: `vendor.${to}`,
          entityType: "vendor",
          entityId: id,
          ...(reason ? { metadata: { reasonLength: reason.length } } : {}),
        },
      });
      return tx.vendor.findUniqueOrThrow({ where: { id }, include: withApplicant });
    });

    await this.notifyDecision(vendor, to as "approved" | "rejected" | "suspended");
    return toVendorDto(vendor);
  }

  private async notifyDecision(
    vendor: VendorWithApplicant,
    decision: "approved" | "rejected" | "suspended",
  ) {
    const admins = await this.prisma.vendorMember.findMany({
      where: { vendorId: vendor.id, role: "vendor_admin" },
      select: { user: { select: { email: true, locale: true } } },
    });
    const name = vendor.tradeName ?? vendor.legalName;
    await Promise.all(
      admins.map(({ user }) => {
        const locale = asMailLocale(user.locale);
        const path = decision === "approved" ? "vendor" : "account";
        return this.mail.send(
          user.email,
          templates.vendorDecision(
            locale,
            name,
            decision,
            `${this.webOrigin}/${locale}/${path}`,
            vendor.rejectionReason,
          ),
        );
      }),
    );
  }

  async auditLog(entityType?: string, entityId?: string): Promise<AuditLogEntryDto[]> {
    const rows = await this.prisma.auditLog.findMany({
      where: { ...(entityType ? { entityType } : {}), ...(entityId ? { entityId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      actorId: r.actorId,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      metadata: r.metadata,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  // ---------------------------------------------------------------------------
  // Vendor portal (vendor_staff and vendor_admin of an approved vendor)
  // ---------------------------------------------------------------------------

  /**
   * Re-checks membership and vendor status in the database: access tokens live up to 15 minutes,
   * and a suspension must take effect immediately.
   */
  private async requireMembership(user: AuthUser) {
    if (!user.vendorId) throw new ForbiddenException("You are not a member of an approved vendor");
    const membership = await this.prisma.vendorMember.findUnique({
      where: { userId: user.id },
      include: { vendor: true },
    });
    if (
      !membership ||
      membership.vendorId !== user.vendorId ||
      membership.vendor.status !== "approved"
    ) {
      throw new ForbiddenException("Your vendor account is not active");
    }
    return membership;
  }

  private async requireVendorAdmin(user: AuthUser) {
    const membership = await this.requireMembership(user);
    if (membership.role !== "vendor_admin")
      throw new ForbiddenException("Only vendor admins can do this");
    return membership;
  }

  async portal(user: AuthUser): Promise<VendorPortalDto> {
    const { vendor, role } = await this.requireMembership(user);
    return {
      id: vendor.id,
      legalName: vendor.legalName,
      tradeName: vendor.tradeName,
      country: vendor.country,
      status: vendor.status,
      myRole: role,
    };
  }

  async members(user: AuthUser): Promise<VendorMemberDto[]> {
    const { vendorId } = await this.requireMembership(user);
    const members = await this.prisma.vendorMember.findMany({
      where: { vendorId },
      include: { user: { select: { email: true, name: true } } },
      orderBy: { createdAt: "asc" },
    });
    return members.map((m) => ({
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      role: m.role,
      joinedAt: m.createdAt.toISOString(),
    }));
  }

  async invitations(user: AuthUser): Promise<InvitationDto[]> {
    const { vendorId } = await this.requireVendorAdmin(user);
    const rows = await this.prisma.vendorInvitation.findMany({
      where: { vendorId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role,
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async invite(user: AuthUser, dto: CreateInvitationDto): Promise<InvitationDto> {
    const { vendor } = await this.requireVendorAdmin(user);
    const email = normalizeEmail(dto.email);

    const alreadyMember = await this.prisma.vendorMember.findFirst({
      where: { user: { email } },
      select: { vendorId: true },
    });
    if (alreadyMember) throw new ConflictException("This person already belongs to a vendor");

    const token = randomToken();
    const invitation = await this.prisma.$transaction(async (tx) => {
      // A new invitation replaces any outstanding one for the same email.
      await tx.vendorInvitation.updateMany({
        where: { vendorId: vendor.id, email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const created = await tx.vendorInvitation.create({
        data: {
          vendorId: vendor.id,
          email,
          role: dto.role,
          tokenHash: sha256(token),
          invitedById: user.id,
          expiresAt: new Date(Date.now() + this.invitationTtlMs),
        },
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: "vendor.invitation_created",
          entityType: "vendor_invitation",
          entityId: created.id,
          metadata: { vendorId: vendor.id, role: dto.role },
        },
        tx,
      );
      return created;
    });

    const locale = asMailLocale(dto.locale);
    const link = `${this.webOrigin}/${locale}/vendor/invitations/accept?token=${encodeURIComponent(token)}`;
    await this.mail.send(
      email,
      templates.vendorInvitation(locale, vendor.tradeName ?? vendor.legalName, link),
    );

    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
      createdAt: invitation.createdAt.toISOString(),
    };
  }

  async revokeInvitation(user: AuthUser, invitationId: string): Promise<void> {
    const { vendorId } = await this.requireVendorAdmin(user);
    const result = await this.prisma.vendorInvitation.updateMany({
      where: { id: invitationId, vendorId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count === 0) throw new NotFoundException("Invitation not found");
    await this.audit.record({
      actorId: user.id,
      action: "vendor.invitation_revoked",
      entityType: "vendor_invitation",
      entityId: invitationId,
    });
  }

  /** Accepts an invitation for the signed-in user. The invitation email must match the account. */
  async acceptInvitation(user: AuthUser, token: string): Promise<void> {
    const invitation = await this.prisma.vendorInvitation.findUnique({
      where: { tokenHash: sha256(token) },
      include: { vendor: { select: { status: true } } },
    });
    if (
      !invitation ||
      invitation.acceptedAt ||
      invitation.revokedAt ||
      invitation.expiresAt <= new Date() ||
      invitation.vendor.status !== "approved"
    ) {
      throw new UnauthorizedException("This invitation is invalid or has expired");
    }
    const account = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { email: true },
    });
    if (account.email !== invitation.email) {
      throw new ForbiddenException("This invitation was sent to a different email address");
    }

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.vendorMember.findUnique({
        where: { userId: user.id },
        include: { vendor: { select: { status: true } } },
      });
      if (existing && existing.vendor.status !== "rejected") {
        throw new ConflictException("You already belong to a vendor");
      }
      if (existing) await tx.vendorMember.delete({ where: { userId: user.id } });
      const claimed = await tx.vendorInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count === 0)
        throw new UnauthorizedException("This invitation has already been used");
      await tx.vendorMember.create({
        data: { vendorId: invitation.vendorId, userId: user.id, role: invitation.role },
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: "vendor.invitation_accepted",
          entityType: "vendor_invitation",
          entityId: invitation.id,
          metadata: { vendorId: invitation.vendorId, role: invitation.role },
        },
        tx,
      );
    });
  }
}
