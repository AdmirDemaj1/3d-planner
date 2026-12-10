import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { type Index, Meilisearch } from "meilisearch";
import type { Env } from "../config/env.js";
import { PrismaService } from "../prisma/prisma.service.js";

/**
 * One search document per **variant** of a published product. Filters such as "width 180–220 cm
 * and under AED 3,000" must hold for the same variant, so they are evaluated per variant and the
 * results are collapsed to one hit per product with Meilisearch's `distinct: productId`.
 */
export interface ProductSearchDoc {
  id: string;
  productId: string;
  slug: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  brand: string | null;
  categoryId: string;
  categorySlug: string;
  styleTags: string[];
  colours: string[];
  materials: string[];
  variantNameEn: string;
  variantNameAr: string;
  sku: string;
  priceMinor: number;
  currency: string;
  stock: number;
  inStock: boolean;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  has3d: boolean;
  imageUrl: string | null;
  /** Unix seconds, for "newest" sorting. */
  publishedAt: number;
}

export const FILTERABLE = [
  "productId",
  "categorySlug",
  "colours",
  "materials",
  "styleTags",
  "brand",
  "priceMinor",
  "widthMm",
  "depthMm",
  "heightMm",
  "inStock",
  "has3d",
] as const;

const SEARCHABLE = [
  "titleEn",
  "titleAr",
  "brand",
  "styleTags",
  "variantNameEn",
  "variantNameAr",
  "sku",
  "colours",
  "materials",
  "descriptionEn",
  "descriptionAr",
];

@Injectable()
export class SearchService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SearchService.name);
  private readonly client: Meilisearch;
  readonly indexName: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
  ) {
    this.client = new Meilisearch({
      host: config.get("MEILI_URL", { infer: true }),
      apiKey: config.get("MEILI_MASTER_KEY", { infer: true }),
    });
    this.indexName = `${config.get("MEILI_INDEX_PREFIX", { infer: true })}products`;
  }

  get index(): Index<ProductSearchDoc> {
    return this.client.index<ProductSearchDoc>(this.indexName);
  }

  /** Creates the index and applies settings; rebuilds it when empty (e.g. a fresh Meilisearch). */
  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.ensureIndex();
      const stats = await this.index.getStats();
      if (stats.numberOfDocuments === 0) await this.reindexAll();
    } catch (error) {
      this.logger.warn(`Search index not ready: ${(error as Error).message}`);
    }
  }

  async ensureIndex(): Promise<void> {
    await this.client.createIndex(this.indexName, { primaryKey: "id" }).waitTask();
    await this.index
      .updateSettings({
        searchableAttributes: SEARCHABLE,
        filterableAttributes: [...FILTERABLE],
        sortableAttributes: ["priceMinor", "publishedAt"],
        // Typo tolerance is on by default; SKUs must match exactly.
        typoTolerance: { disableOnAttributes: ["sku"] },
        pagination: { maxTotalHits: 5000 },
        faceting: { maxValuesPerFacet: 50 },
      })
      .waitTask();
  }

  /** Search documents (one per variant) of published products. */
  async docsFor(productIds?: string[]): Promise<ProductSearchDoc[]> {
    const products = await this.prisma.product.findMany({
      where: { status: "published", ...(productIds ? { id: { in: productIds } } : {}) },
      include: {
        category: true,
        variants: true,
        media: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 1 },
      },
    });
    return products.flatMap((p) =>
      p.variants.map((v) => ({
        id: v.id,
        productId: p.id,
        slug: p.slug,
        titleEn: p.titleEn,
        titleAr: p.titleAr,
        descriptionEn: p.descriptionEn.slice(0, 1000),
        descriptionAr: p.descriptionAr.slice(0, 1000),
        brand: p.brand,
        categoryId: p.categoryId,
        categorySlug: p.category.slug,
        styleTags: p.styleTags,
        colours: [...new Set([...p.colours, ...(v.colour ? [v.colour.toLowerCase()] : [])])],
        materials: [
          ...new Set([...p.materials, ...(v.material ? [v.material.toLowerCase()] : [])]),
        ],
        variantNameEn: v.nameEn,
        variantNameAr: v.nameAr,
        sku: v.sku,
        priceMinor: v.priceMinor,
        currency: v.currency,
        stock: v.stock,
        inStock: v.stock > 0,
        widthMm: v.widthMm,
        depthMm: v.depthMm,
        heightMm: v.heightMm,
        has3d: v.activeAssetId !== null,
        imageUrl: p.media[0] ? `/v1/media/${p.media[0].id}` : null,
        publishedAt: Math.floor((p.publishedAt ?? p.updatedAt).getTime() / 1000),
      })),
    );
  }

  /**
   * Re-indexes one product (call after any change to it, its variants, media or 3D models).
   * Unpublished products are removed. Tasks on one index run in order, so delete-then-add is safe.
   * Never throws: search is eventually consistent and can be rebuilt with reindexAll().
   */
  async reindexProduct(productId: string): Promise<void> {
    try {
      await this.index.deleteDocuments({ filter: `productId = ${JSON.stringify(productId)}` });
      const docs = await this.docsFor([productId]);
      if (docs.length) await this.index.addDocuments(docs);
    } catch (error) {
      this.logger.error(`Re-indexing product ${productId} failed: ${(error as Error).message}`);
    }
    // Other indexes of the catalog (product embeddings) follow the same changes.
    for (const listener of this.listeners) {
      await listener(productId).catch((error: unknown) =>
        this.logger.error(`Product change listener failed: ${(error as Error).message}`),
      );
    }
  }

  private readonly listeners: ((productId: string) => Promise<void>)[] = [];

  /** Called after every product re-index (any change to a product, its variants or media). */
  onProductChanged(listener: (productId: string) => Promise<void>): void {
    this.listeners.push(listener);
  }

  /** Rebuilds the whole index from the database. Returns the number of documents indexed. */
  async reindexAll(): Promise<number> {
    await this.ensureIndex();
    await this.index.deleteAllDocuments().waitTask();
    const docs = await this.docsFor();
    for (let i = 0; i < docs.length; i += 1000) {
      await this.index.addDocuments(docs.slice(i, i + 1000)).waitTask();
    }
    this.logger.log(`Search index rebuilt with ${docs.length} variant documents`);
    return docs.length;
  }

  /** Waits until every queued indexing task has finished (tests and admin tools). */
  async settle(): Promise<void> {
    const tasks = await this.client.tasks.getTasks({
      indexUids: [this.indexName],
      statuses: ["enqueued", "processing"],
    });
    for (const task of tasks.results) await this.client.tasks.waitForTask(task.uid);
  }
}
