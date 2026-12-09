import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.js";
import type { PlacementRule } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { SearchService } from "../search/search.service.js";
import demoCatalog from "./demo-catalog.json" with { type: "json" };
import { HOUSE_VENDOR_ID } from "./catalog.service.js";

export interface DemoProduct {
  slug: string;
  titleEn: string;
  titleAr: string;
  category: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  priceAed: number;
  stock: number;
  styleTags: string[];
  colours: string[];
  materials: string[];
  placement?: string;
}

export const DEMO_CATALOG = demoCatalog as DemoProduct[];

/**
 * Seeds the house vendor's demo catalog (about 70 products with exact sizes, styles and stock) so
 * the planner and the AI designer have real furniture to work with locally. Only missing
 * products are created; admin edits are never overwritten. Off in tests and when
 * SEED_DEMO_CATALOG=false.
 */
@Injectable()
export class DemoCatalogSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(DemoCatalogSeeder.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly search: SearchService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.get("SEED_DEMO_CATALOG", { infer: true })) return;
    const vendor = await this.prisma.vendor.findUnique({ where: { id: HOUSE_VENDOR_ID } });
    if (!vendor) return;
    const categories = new Map(
      (await this.prisma.category.findMany({ select: { id: true, slug: true } })).map((c) => [
        c.slug,
        c.id,
      ]),
    );
    const existing = new Set(
      (
        await this.prisma.product.findMany({
          where: { slug: { in: DEMO_CATALOG.map((p) => p.slug) } },
          select: { slug: true },
        })
      ).map((p) => p.slug),
    );
    let created = 0;
    for (const p of DEMO_CATALOG) {
      const categoryId = categories.get(p.category);
      if (existing.has(p.slug) || !categoryId) continue;
      const product = await this.prisma.product.create({
        data: {
          vendorId: HOUSE_VENDOR_ID,
          categoryId,
          slug: p.slug,
          titleEn: p.titleEn,
          titleAr: p.titleAr,
          descriptionEn: `${p.titleEn}. Demo product of the HomeCraft house collection.`,
          brand: "HomeCraft",
          ...(p.placement ? { placement: p.placement as PlacementRule } : {}),
          styleTags: p.styleTags,
          colours: p.colours,
          materials: p.materials,
          status: "published",
          publishedAt: new Date(),
          variants: {
            create: {
              sku: `DEMO-${p.slug.slice(5).toUpperCase()}`.slice(0, 64),
              priceMinor: p.priceAed * 100,
              currency: "AED",
              stock: p.stock,
              widthMm: p.widthMm,
              depthMm: p.depthMm,
              heightMm: p.heightMm,
              colour: p.colours[0] ?? null,
              material: p.materials[0] ?? null,
            },
          },
        },
      });
      await this.search.reindexProduct(product.id);
      created++;
    }
    if (created) this.logger.log(`Demo catalog: ${created} products created`);
  }
}
