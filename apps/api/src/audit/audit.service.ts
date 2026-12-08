import { Injectable, Logger } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";

export type AuditAction =
  | "auth.registered"
  | "auth.signed_in"
  | "auth.sign_in_failed"
  | "auth.signed_out"
  | "auth.oauth_linked"
  | "auth.refresh_reuse_detected"
  | "auth.password_reset_requested"
  | "auth.password_reset"
  | "vendor.applied"
  | "vendor.approved"
  | "vendor.rejected"
  | "vendor.suspended"
  | "vendor.invitation_created"
  | "vendor.invitation_revoked"
  | "vendor.invitation_accepted"
  | "order.placed"
  | "order.confirmed"
  | "order.shipped"
  | "order.delivered"
  | "order.cancelled"
  | "order.refunded";

export interface AuditEntry {
  actorId: string | null;
  action: AuditAction;
  entityType: "user" | "vendor" | "vendor_invitation" | "order";
  entityId?: string | null;
  /** Never put personal data (emails, names, phone numbers, IPs) here — ids and codes only. */
  metadata?: Prisma.InputJsonObject;
}

/** Append-only audit trail. Failures are logged but never break the user's request. */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    try {
      await client.auditLog.create({
        data: {
          actorId: entry.actorId,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId ?? null,
          ...(entry.metadata ? { metadata: entry.metadata } : {}),
        },
      });
    } catch (error) {
      if (tx) throw error; // inside a transaction the caller must roll back
      this.logger.error(`Failed to write audit entry ${entry.action}`, (error as Error).stack);
    }
  }
}
