import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { randomToken, sha256 } from "../auth/token.service.js";
import { ErrorCode } from "../common/error-response.js";
import type { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { PlatformSettingsService } from "../settings/platform-settings.service.js";
import {
  type BulkAddResultDto,
  type CartDto,
  type CartLineDto,
  type LineIssue,
  MAX_LINE_QUANTITY,
  type SkippedItemDto,
} from "./cart.dto.js";

/** Who the cart belongs to for this request. */
export interface CartOwner {
  userId?: string | undefined;
  guestToken?: string | undefined;
}

export interface CartResult<T> {
  value: T;
  /** Set when a new guest cookie must be issued. */
  newGuestToken?: string;
  /** Set when the guest cookie should be cleared (cart merged into the user's). */
  clearGuestToken?: boolean;
}

const cartInclude = {
  items: {
    orderBy: { createdAt: "asc" },
    include: {
      variant: {
        include: {
          product: {
            include: { media: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 1 } },
          },
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

type CartWithItems = Prisma.CartGetPayload<{ include: typeof cartInclude }>;

@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
  ) {}

  /**
   * Finds (or creates) the cart for this request. A signed-in user who still carries a guest cookie
   * gets the guest cart merged into theirs (quantities added, capped at 99), and the cookie cleared.
   */
  private async resolve(owner: CartOwner, create: boolean): Promise<CartResult<string | null>> {
    const guestHash = owner.guestToken ? sha256(owner.guestToken) : undefined;
    const guest = guestHash
      ? await this.prisma.cart.findUnique({ where: { guestTokenHash: guestHash } })
      : null;

    if (owner.userId) {
      const userCart =
        (await this.prisma.cart.findUnique({ where: { userId: owner.userId } })) ??
        (create || guest
          ? await this.prisma.cart.create({ data: { userId: owner.userId } })
          : null);
      if (guest && userCart) {
        await this.merge(guest.id, userCart.id);
        return { value: userCart.id, clearGuestToken: true };
      }
      return {
        value: userCart?.id ?? null,
        ...(owner.guestToken && !guest ? { clearGuestToken: true } : {}),
      };
    }

    if (guest) return { value: guest.id };
    if (!create) return { value: null };
    const token = randomToken();
    const cart = await this.prisma.cart.create({ data: { guestTokenHash: sha256(token) } });
    return { value: cart.id, newGuestToken: token };
  }

  private async merge(fromCartId: string, intoCartId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const items = await tx.cartItem.findMany({ where: { cartId: fromCartId } });
      for (const item of items) {
        const existing = await tx.cartItem.findUnique({
          where: { cartId_variantId: { cartId: intoCartId, variantId: item.variantId } },
        });
        await tx.cartItem.upsert({
          where: { cartId_variantId: { cartId: intoCartId, variantId: item.variantId } },
          create: {
            cartId: intoCartId,
            variantId: item.variantId,
            quantity: item.quantity,
            unitPriceAtAddMinor: item.unitPriceAtAddMinor,
          },
          update: {
            quantity: Math.min(MAX_LINE_QUANTITY, (existing?.quantity ?? 0) + item.quantity),
          },
        });
      }
      await tx.cart.delete({ where: { id: fromCartId } });
    });
  }

  private async load(cartId: string | null): Promise<CartWithItems | null> {
    return cartId
      ? this.prisma.cart.findUnique({ where: { id: cartId }, include: cartInclude })
      : null;
  }

  /** Prices, stock and totals are always computed from the live catalog. */
  async toDto(cart: CartWithItems | null): Promise<CartDto> {
    const rule = await this.settings.delivery();
    const items: CartLineDto[] = (cart?.items ?? []).map((item) => {
      const v = item.variant;
      const p = v.product;
      let issue: LineIssue | null = null;
      if (p.status !== "published") issue = "unpublished";
      else if (v.stock === 0) issue = "out_of_stock";
      else if (v.stock < item.quantity) issue = "insufficient_stock";
      else if (v.priceMinor !== item.unitPriceAtAddMinor) issue = "price_changed";
      return {
        variantId: v.id,
        productId: p.id,
        slug: p.slug,
        titleEn: p.titleEn,
        titleAr: p.titleAr,
        variantNameEn: v.nameEn,
        variantNameAr: v.nameAr,
        sku: v.sku,
        imageUrl: p.media[0] ? `/v1/media/${p.media[0].id}` : null,
        quantity: item.quantity,
        unitPriceMinor: v.priceMinor,
        unitPriceAtAddMinor: item.unitPriceAtAddMinor,
        lineTotalMinor: v.priceMinor * item.quantity,
        currency: v.currency,
        stock: v.stock,
        widthMm: v.widthMm,
        depthMm: v.depthMm,
        heightMm: v.heightMm,
        issue,
      };
    });
    const blocking = (i: CartLineDto) => i.issue !== null && i.issue !== "price_changed";
    const subtotalMinor = items
      .filter((i) => !blocking(i))
      .reduce((sum, i) => sum + i.lineTotalMinor, 0);
    const deliveryFeeMinor = this.settings.deliveryFeeFor(subtotalMinor, rule);
    return {
      items,
      itemCount: items.reduce((n, i) => n + i.quantity, 0),
      subtotalMinor,
      deliveryFeeMinor,
      totalMinor: subtotalMinor + deliveryFeeMinor,
      currency: items[0]?.currency ?? "AED",
      freeDeliveryThresholdMinor: rule.freeThresholdMinor,
      canCheckout: items.length > 0 && !items.some(blocking),
    };
  }

  async get(owner: CartOwner): Promise<CartResult<CartDto>> {
    const { value: cartId, ...cookie } = await this.resolve(owner, false);
    return { value: await this.toDto(await this.load(cartId)), ...cookie };
  }

  /** Returns why a variant cannot be added with this total quantity, or null if it can. */
  private async check(variantId: string, totalQuantity: number) {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: { product: { select: { status: true } } },
    });
    if (!variant) return { variant: null, reason: "not_found" as const };
    if (variant.product.status !== "published") return { variant, reason: "unpublished" as const };
    if (variant.stock === 0) return { variant, reason: "out_of_stock" as const };
    if (variant.stock < totalQuantity) return { variant, reason: "insufficient_stock" as const };
    return { variant, reason: null };
  }

  async add(owner: CartOwner, variantId: string, quantity: number): Promise<CartResult<CartDto>> {
    const { value: cartId, ...cookie } = await this.resolve(owner, true);
    const existing = await this.prisma.cartItem.findUnique({
      where: { cartId_variantId: { cartId: cartId!, variantId } },
    });
    const total = Math.min(MAX_LINE_QUANTITY, (existing?.quantity ?? 0) + quantity);
    const { variant, reason } = await this.check(variantId, total);
    if (!variant || reason === "unpublished") {
      throw new NotFoundException("This product is not available");
    }
    if (reason) {
      throw new ConflictException({
        code: ErrorCode.OUT_OF_STOCK,
        message:
          variant.stock === 0 ? "This item is out of stock" : `Only ${variant.stock} in stock`,
        details: { variantId, available: variant.stock },
      });
    }
    await this.prisma.cartItem.upsert({
      where: { cartId_variantId: { cartId: cartId!, variantId } },
      create: {
        cartId: cartId!,
        variantId,
        quantity: total,
        unitPriceAtAddMinor: variant.priceMinor,
      },
      update: { quantity: total },
    });
    return { value: await this.toDto(await this.load(cartId)), ...cookie };
  }

  /** Adds many items (e.g. a whole design). Unavailable items are skipped and reported. */
  async addMany(
    owner: CartOwner,
    items: { variantId: string; quantity: number }[],
  ): Promise<CartResult<BulkAddResultDto>> {
    const { value: cartId, ...cookie } = await this.resolve(owner, true);
    const skipped: SkippedItemDto[] = [];
    // Combine duplicates (a design can contain the same chair four times).
    const wanted = new Map<string, number>();
    for (const i of items) wanted.set(i.variantId, (wanted.get(i.variantId) ?? 0) + i.quantity);
    for (const [variantId, quantity] of wanted) {
      const existing = await this.prisma.cartItem.findUnique({
        where: { cartId_variantId: { cartId: cartId!, variantId } },
      });
      const total = Math.min(MAX_LINE_QUANTITY, (existing?.quantity ?? 0) + quantity);
      const { variant, reason } = await this.check(variantId, total);
      if (!variant || reason) {
        skipped.push({ variantId, reason: reason ?? "not_found" });
        continue;
      }
      await this.prisma.cartItem.upsert({
        where: { cartId_variantId: { cartId: cartId!, variantId } },
        create: {
          cartId: cartId!,
          variantId,
          quantity: total,
          unitPriceAtAddMinor: variant.priceMinor,
        },
        update: { quantity: total },
      });
    }
    return { value: { cart: await this.toDto(await this.load(cartId)), skipped }, ...cookie };
  }

  async setQuantity(
    owner: CartOwner,
    variantId: string,
    quantity: number,
  ): Promise<CartResult<CartDto>> {
    const { value: cartId, ...cookie } = await this.resolve(owner, false);
    if (!cartId) throw new NotFoundException("Item not in cart");
    const item = await this.prisma.cartItem.findUnique({
      where: { cartId_variantId: { cartId, variantId } },
    });
    if (!item) throw new NotFoundException("Item not in cart");
    if (quantity === 0) {
      await this.prisma.cartItem.delete({ where: { cartId_variantId: { cartId, variantId } } });
    } else {
      const { variant, reason } = await this.check(variantId, quantity);
      if (variant && (reason === "out_of_stock" || reason === "insufficient_stock")) {
        throw new ConflictException({
          code: ErrorCode.OUT_OF_STOCK,
          message: `Only ${variant.stock} in stock`,
          details: { variantId, available: variant.stock },
        });
      }
      // Changing the quantity also acknowledges the current price.
      await this.prisma.cartItem.update({
        where: { cartId_variantId: { cartId, variantId } },
        data: { quantity, ...(variant ? { unitPriceAtAddMinor: variant.priceMinor } : {}) },
      });
    }
    return { value: await this.toDto(await this.load(cartId)), ...cookie };
  }

  async clear(owner: CartOwner): Promise<CartResult<CartDto>> {
    const { value: cartId, ...cookie } = await this.resolve(owner, false);
    if (cartId) await this.prisma.cartItem.deleteMany({ where: { cartId } });
    return { value: await this.toDto(null), ...cookie };
  }

  /** The signed-in user's cart with everything checkout needs (after any guest merge). */
  async forCheckout(owner: CartOwner): Promise<CartResult<CartWithItems | null>> {
    const { value: cartId, ...cookie } = await this.resolve(owner, false);
    return { value: await this.load(cartId), ...cookie };
  }
}
