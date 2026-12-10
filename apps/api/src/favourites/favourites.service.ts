import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import { SearchService } from "../search/search.service.js";
import type { ProductCardDto } from "../storefront/storefront.dto.js";
import { toCard } from "../storefront/storefront.service.js";

/** Products a shopper saved (Sprint 13). Only published products are listed. */
@Injectable()
export class FavouritesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly search: SearchService,
  ) {}

  async ids(userId: string): Promise<string[]> {
    const rows = await this.prisma.favourite.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { productId: true },
    });
    return rows.map((r) => r.productId);
  }

  /** Saved products as store cards (the cheapest in-stock option, else the cheapest), newest first. */
  async list(userId: string): Promise<ProductCardDto[]> {
    const ids = await this.ids(userId);
    if (!ids.length) return [];
    const docs = await this.search.docsFor(ids);
    const best = new Map<string, (typeof docs)[number]>();
    for (const d of docs) {
      const cur = best.get(d.productId);
      const better =
        !cur ||
        (d.inStock && !cur.inStock) ||
        (d.inStock === cur.inStock && d.priceMinor < cur.priceMinor);
      if (better) best.set(d.productId, d);
    }
    return ids.flatMap((id) => {
      const d = best.get(id);
      return d ? [toCard(d)] : [];
    });
  }

  async add(userId: string, productId: string): Promise<void> {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, status: "published" },
      select: { id: true },
    });
    if (!product) throw new NotFoundException("Product not found");
    await this.prisma.favourite.upsert({
      where: { userId_productId: { userId, productId } },
      create: { userId, productId },
      update: {},
    });
  }

  async remove(userId: string, productId: string): Promise<void> {
    await this.prisma.favourite.deleteMany({ where: { userId, productId } });
  }
}
