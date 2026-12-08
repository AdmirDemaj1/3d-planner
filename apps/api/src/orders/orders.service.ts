import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuditService } from "../audit/audit.service.js";
import type { AuthUser } from "../auth/roles.js";
import { type CartOwner, type CartResult, CartService } from "../cart/cart.service.js";
import { ErrorCode } from "../common/error-response.js";
import { type Env, primaryWebOrigin } from "../config/env.js";
import type { OrderStatus, Prisma } from "../generated/prisma/client.js";
import { MailService } from "../notifications/mail.service.js";
import { asMailLocale, templates } from "../notifications/templates.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { SearchService } from "../search/search.service.js";
import { PlatformSettingsService } from "../settings/platform-settings.service.js";
import {
  type CheckoutDto,
  type CheckoutOptionsDto,
  EMIRATES,
  type ListOrdersQueryDto,
  type OrderDto,
  type OrderListDto,
  type ShippingAddressDto,
  type UpdateOrderStatusDto,
} from "./orders.dto.js";
import { PaymentProviders } from "./payments/payment-provider.js";

const orderInclude = {
  items: true,
  events: { orderBy: { createdAt: "asc" } },
} satisfies Prisma.OrderInclude;
type FullOrder = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

/** Allowed admin transitions. Cancelling restores stock. */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  placed: ["confirmed", "cancelled"],
  confirmed: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: [],
};

const TIMESTAMP: Partial<
  Record<OrderStatus, "confirmedAt" | "shippedAt" | "deliveredAt" | "cancelledAt">
> = {
  confirmed: "confirmedAt",
  shipped: "shippedAt",
  delivered: "deliveredAt",
  cancelled: "cancelledAt",
};

function toOrderDto(
  o: FullOrder,
  customer?: { id: string; email: string; name: string | null },
): OrderDto {
  return {
    number: o.number,
    status: o.status,
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    currency: o.currency,
    subtotalMinor: o.subtotalMinor,
    deliveryFeeMinor: o.deliveryFeeMinor,
    totalMinor: o.totalMinor,
    shippingAddress: o.shippingAddress as unknown as ShippingAddressDto,
    trackingNumber: o.trackingNumber,
    cancelledReason: o.cancelledReason,
    placedAt: o.placedAt.toISOString(),
    items: o.items.map((i) => ({
      productSlug: i.productSlug,
      titleEn: i.titleEn,
      titleAr: i.titleAr,
      variantNameEn: i.variantNameEn,
      variantNameAr: i.variantNameAr,
      sku: i.sku,
      unitPriceMinor: i.unitPriceMinor,
      quantity: i.quantity,
      lineTotalMinor: i.lineTotalMinor,
      widthMm: i.widthMm,
      depthMm: i.depthMm,
      heightMm: i.heightMm,
    })),
    events: o.events.map((e) => ({
      status: e.status,
      note: e.note,
      at: e.createdAt.toISOString(),
    })),
    cancellable: o.status === "placed",
    ...(customer ? { customer } : {}),
  };
}

function money(minor: number, currency: string, locale: "en" | "ar"): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-AE" : "en-AE", {
    style: "currency",
    currency,
  }).format(minor / 100);
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);
  private readonly webOrigin: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly cart: CartService,
    private readonly payments: PaymentProviders,
    private readonly settings: PlatformSettingsService,
    private readonly search: SearchService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {
    this.webOrigin = primaryWebOrigin({ WEB_ORIGIN: config.get("WEB_ORIGIN", { infer: true }) });
  }

  async options(): Promise<CheckoutOptionsDto> {
    const rule = await this.settings.delivery();
    return {
      paymentMethods: this.payments.list().map((p) => ({ id: p.method, online: p.online })),
      emirates: [...EMIRATES],
      deliveryFeeMinor: rule.feeMinor,
      freeDeliveryThresholdMinor: rule.freeThresholdMinor,
    };
  }

  /**
   * Places an order from the user's cart. Safe to retry with the same Idempotency-Key. Stock is
   * reserved atomically (a conditional decrement per line inside one transaction), so two shoppers
   * can never buy the last unit twice.
   */
  async checkout(
    user: AuthUser,
    owner: CartOwner,
    dto: CheckoutDto,
    idempotencyKey: string,
  ): Promise<CartResult<OrderDto>> {
    const previous = await this.prisma.order.findUnique({
      where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } },
      include: orderInclude,
    });
    if (previous) return { value: toOrderDto(previous) };

    const provider = this.payments.get(dto.paymentMethod);
    if (!provider) throw new BadRequestException("This payment method is not available");

    const { value: cart, ...cookie } = await this.cart.forCheckout(owner);
    const summary = await this.cart.toDto(cart);
    if (!cart || summary.items.length === 0) {
      throw new BadRequestException({ code: ErrorCode.CART_EMPTY, message: "Your cart is empty" });
    }
    if (!summary.canCheckout) {
      throw new ConflictException({
        code: ErrorCode.OUT_OF_STOCK,
        message: "Some items are no longer available in the quantity you chose",
        details: summary.items
          .filter((i) => i.issue && i.issue !== "price_changed")
          .map((i) => ({ variantId: i.variantId, issue: i.issue, available: i.stock })),
      });
    }
    if (summary.totalMinor !== dto.expectedTotalMinor) {
      throw new ConflictException({
        code: ErrorCode.PRICE_CHANGED,
        message: "Prices changed since you reviewed your cart. Please review the new total.",
        details: { totalMinor: summary.totalMinor },
      });
    }

    const locale = dto.locale ?? "en";
    let order: FullOrder;
    try {
      order = await this.prisma.$transaction(async (tx) => {
        for (const line of cart.items) {
          const reserved = await tx.productVariant.updateMany({
            where: { id: line.variantId, stock: { gte: line.quantity } },
            data: { stock: { decrement: line.quantity } },
          });
          if (reserved.count === 0) {
            throw new ConflictException({
              code: ErrorCode.OUT_OF_STOCK,
              message: "An item just sold out. Please review your cart.",
              details: [{ variantId: line.variantId, issue: "insufficient_stock" }],
            });
          }
        }
        const rows = await tx.$queryRaw<{ nextval: bigint }[]>`SELECT nextval('order_number_seq')`;
        const number = `HC-${rows[0]!.nextval.toString().padStart(6, "0")}`;
        return tx.order.create({
          data: {
            number,
            userId: user.id,
            paymentMethod: provider.method,
            currency: summary.currency,
            subtotalMinor: summary.subtotalMinor,
            deliveryFeeMinor: summary.deliveryFeeMinor,
            totalMinor: summary.totalMinor,
            shippingAddress: { ...dto.shippingAddress, country: "AE" } as Prisma.InputJsonObject,
            locale,
            idempotencyKey,
            items: {
              create: cart.items.map((line) => {
                const v = line.variant;
                return {
                  vendorId: v.product.vendorId,
                  productId: v.productId,
                  variantId: v.id,
                  productSlug: v.product.slug,
                  titleEn: v.product.titleEn,
                  titleAr: v.product.titleAr,
                  variantNameEn: v.nameEn,
                  variantNameAr: v.nameAr,
                  sku: v.sku,
                  unitPriceMinor: v.priceMinor,
                  quantity: line.quantity,
                  lineTotalMinor: v.priceMinor * line.quantity,
                  widthMm: v.widthMm,
                  depthMm: v.depthMm,
                  heightMm: v.heightMm,
                };
              }),
            },
            events: { create: { status: "placed", actorId: user.id } },
          },
          include: orderInclude,
        });
      });
    } catch (error) {
      // A concurrent retry with the same key won the race: return its order.
      if ((error as { code?: string }).code === "P2002") {
        const winner = await this.prisma.order.findUnique({
          where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } },
          include: orderInclude,
        });
        if (winner) return { value: toOrderDto(winner) };
      }
      throw error;
    }

    await this.prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    const payment = await provider.start(order);
    if (payment.paymentStatus !== order.paymentStatus) {
      await this.prisma.order.update({
        where: { id: order.id },
        data: { paymentStatus: payment.paymentStatus },
      });
      order.paymentStatus = payment.paymentStatus;
    }
    await this.afterStockChange(order);
    await this.audit.record({
      actorId: user.id,
      action: "order.placed",
      entityType: "order",
      entityId: order.id,
    });

    const account = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { email: true },
    });
    if (account) {
      const mailLocale = asMailLocale(locale);
      await this.mail.send(
        account.email,
        templates.orderPlaced(
          mailLocale,
          order.number,
          money(order.totalMinor, order.currency, mailLocale),
          `${this.webOrigin}/${mailLocale}/orders/${order.number}`,
        ),
      );
    }
    return {
      value: {
        ...toOrderDto(order),
        ...(payment.redirectUrl ? { paymentRedirectUrl: payment.redirectUrl } : {}),
      },
      ...cookie,
    };
  }

  /** Stock changed: keep the search index's "in stock" facet accurate. */
  private async afterStockChange(order: { items: { productId: string }[] }): Promise<void> {
    for (const productId of new Set(order.items.map((i) => i.productId))) {
      await this.search.reindexProduct(productId);
    }
  }

  // ---------------------------------------------------------------------------
  // Shopper
  // ---------------------------------------------------------------------------

  async listMine(userId: string, query: ListOrdersQueryDto): Promise<OrderListDto> {
    return this.list({ userId, ...(query.status ? { status: query.status } : {}) }, query, false);
  }

  async getMine(userId: string, number: string): Promise<OrderDto> {
    const order = await this.prisma.order.findFirst({
      where: { number, userId },
      include: orderInclude,
    });
    // 404 (not 403) for other people's orders: do not reveal that the number exists.
    if (!order) throw new NotFoundException("Order not found");
    return toOrderDto(order);
  }

  async cancelMine(user: AuthUser, number: string, reason?: string): Promise<OrderDto> {
    const order = await this.prisma.order.findFirst({
      where: { number, userId: user.id },
      select: { id: true },
    });
    if (!order) throw new NotFoundException("Order not found");
    return this.transition(
      order.id,
      "cancelled",
      user.id,
      { note: reason ?? "Cancelled by customer" },
      ["placed"],
    );
  }

  // ---------------------------------------------------------------------------
  // Admin
  // ---------------------------------------------------------------------------

  private async list(
    where: Prisma.OrderWhereInput,
    query: ListOrdersQueryDto,
    admin: boolean,
  ): Promise<OrderListDto> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: { items: { select: { quantity: true } } },
        orderBy: { placedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.order.count({ where }),
    ]);
    const emails = admin
      ? new Map(
          (
            await this.prisma.user.findMany({
              where: { id: { in: [...new Set(rows.map((r) => r.userId))] } },
              select: { id: true, email: true },
            })
          ).map((u) => [u.id, u.email]),
        )
      : null;
    return {
      items: rows.map((o) => ({
        number: o.number,
        status: o.status,
        paymentStatus: o.paymentStatus,
        totalMinor: o.totalMinor,
        currency: o.currency,
        itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
        placedAt: o.placedAt.toISOString(),
        ...(emails ? { customerEmail: emails.get(o.userId) ?? "" } : {}),
      })),
      total,
      page,
      pageSize,
    };
  }

  listAll(query: ListOrdersQueryDto): Promise<OrderListDto> {
    return this.list(query.status ? { status: query.status } : {}, query, true);
  }

  async getAny(number: string): Promise<OrderDto> {
    const order = await this.prisma.order.findUnique({ where: { number }, include: orderInclude });
    if (!order) throw new NotFoundException("Order not found");
    const customer = await this.prisma.user.findUnique({
      where: { id: order.userId },
      select: { id: true, email: true, name: true },
    });
    return toOrderDto(order, customer ?? undefined);
  }

  async updateStatus(
    adminId: string,
    number: string,
    dto: UpdateOrderStatusDto,
  ): Promise<OrderDto> {
    const order = await this.prisma.order.findUnique({ where: { number }, select: { id: true } });
    if (!order) throw new NotFoundException("Order not found");
    if (dto.status === "cancelled" && !dto.note)
      throw new BadRequestException("Give a reason to cancel");
    await this.transition(order.id, dto.status, adminId, {
      ...(dto.note ? { note: dto.note } : {}),
      ...(dto.trackingNumber ? { trackingNumber: dto.trackingNumber } : {}),
    });
    return this.getAny(number);
  }

  /** Records a refund made outside the platform (no online payments yet, ADR 0010). */
  async markRefunded(adminId: string, number: string, note: string): Promise<OrderDto> {
    const updated = await this.prisma.order.updateMany({
      where: { number, paymentStatus: "paid" },
      data: { paymentStatus: "refunded" },
    });
    if (updated.count === 0) {
      const exists = await this.prisma.order.findUnique({
        where: { number },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException("Order not found");
      throw new ConflictException("Only paid orders can be refunded");
    }
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { number },
      select: { id: true, status: true },
    });
    await this.prisma.orderEvent.create({
      data: {
        orderId: order.id,
        status: order.status,
        note: `Refunded: ${note}`,
        actorId: adminId,
      },
    });
    await this.audit.record({
      actorId: adminId,
      action: "order.refunded",
      entityType: "order",
      entityId: order.id,
    });
    return this.getAny(number);
  }

  /**
   * Moves an order to `to` if allowed (optionally only from `onlyFrom`). Cancelling restores stock;
   * delivering a pay-on-delivery order marks it paid. Runs in one transaction.
   */
  private async transition(
    orderId: string,
    to: OrderStatus,
    actorId: string,
    extra: { note?: string; trackingNumber?: string },
    onlyFrom?: OrderStatus[],
  ): Promise<OrderDto> {
    const order = await this.prisma.$transaction(async (tx) => {
      const current = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { items: true },
      });
      const allowedFrom = (Object.keys(TRANSITIONS) as OrderStatus[]).filter((s) =>
        TRANSITIONS[s].includes(to),
      );
      const from = onlyFrom ? allowedFrom.filter((s) => onlyFrom.includes(s)) : allowedFrom;
      const stamp = TIMESTAMP[to];
      const moved = await tx.order.updateMany({
        where: { id: orderId, status: { in: from } },
        data: {
          status: to,
          ...(stamp ? { [stamp]: new Date() } : {}),
          ...(extra.trackingNumber ? { trackingNumber: extra.trackingNumber } : {}),
          ...(to === "cancelled" ? { cancelledReason: extra.note ?? null } : {}),
          ...(to === "delivered" && current.paymentMethod === "pay_on_delivery"
            ? { paymentStatus: "paid" }
            : {}),
        },
      });
      if (moved.count === 0) {
        throw new ConflictException(`A ${current.status} order cannot be ${to}`);
      }
      if (to === "cancelled") {
        for (const item of current.items) {
          await tx.productVariant.updateMany({
            where: { id: item.variantId },
            data: { stock: { increment: item.quantity } },
          });
        }
      }
      await tx.orderEvent.create({
        data: { orderId, status: to, note: extra.note ?? null, actorId },
      });
      return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude });
    });

    if (to === "cancelled") await this.afterStockChange(order);
    await this.audit.record({
      actorId,
      action: `order.${to}` as "order.cancelled",
      entityType: "order",
      entityId: orderId,
    });
    await this.notify(order, to as "confirmed" | "shipped" | "delivered" | "cancelled");
    return toOrderDto(order);
  }

  private async notify(
    order: FullOrder,
    status: "confirmed" | "shipped" | "delivered" | "cancelled",
  ): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: order.userId },
        select: { email: true },
      });
      if (!user) return;
      const locale = asMailLocale(order.locale);
      const extra =
        status === "shipped"
          ? order.trackingNumber
          : status === "cancelled"
            ? order.cancelledReason
            : null;
      await this.mail.send(
        user.email,
        templates.orderStatus(
          locale,
          order.number,
          status,
          `${this.webOrigin}/${locale}/orders/${order.number}`,
          extra,
        ),
      );
    } catch (error) {
      this.logger.error(`Status email for ${order.number} failed: ${(error as Error).message}`);
    }
  }
}
