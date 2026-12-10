import { Injectable, NotFoundException } from "@nestjs/common";
import { toAssetDto, toCategoryDto } from "../catalog/catalog.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { type ProductSearchDoc, SearchService } from "../search/search.service.js";
import type {
  FacetValueDto,
  PlannerVariantDto,
  ProductCardDto,
  PublicProductDto,
  SearchProductsQueryDto,
  SearchResultDto,
  SitemapEntryDto,
  SuggestionDto,
} from "./storefront.dto.js";

const q = (value: string) => JSON.stringify(value);

/** Builds a Meilisearch filter. Every condition applies to the same variant document. */
export function buildFilter(query: SearchProductsQueryDto): string[] {
  const f: string[] = [];
  if (query.category) f.push(`categorySlug = ${q(query.category)}`);
  const range = (field: string, min?: number, max?: number) => {
    if (min !== undefined) f.push(`${field} >= ${min}`);
    if (max !== undefined) f.push(`${field} <= ${max}`);
  };
  range("priceMinor", query.minPriceMinor, query.maxPriceMinor);
  range("widthMm", query.minWidthMm, query.maxWidthMm);
  range("depthMm", query.minDepthMm, query.maxDepthMm);
  range("heightMm", query.minHeightMm, query.maxHeightMm);
  const anyOf = (field: string, values?: string[]) => {
    if (values?.length) f.push(`${field} IN [${values.map(q).join(", ")}]`);
  };
  anyOf("colours", query.colours);
  anyOf("materials", query.materials);
  anyOf("styleTags", query.styles);
  if (query.inStock) f.push("inStock = true");
  if (query.has3d) f.push("has3d = true");
  return f;
}

function facetList(distribution: Record<string, number> | undefined): FacetValueDto[] {
  return Object.entries(distribution ?? {})
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

export function toCard(doc: ProductSearchDoc): ProductCardDto {
  return {
    productId: doc.productId,
    slug: doc.slug,
    titleEn: doc.titleEn,
    titleAr: doc.titleAr,
    categorySlug: doc.categorySlug,
    variantId: doc.id,
    priceMinor: doc.priceMinor,
    currency: doc.currency,
    widthMm: doc.widthMm,
    depthMm: doc.depthMm,
    heightMm: doc.heightMm,
    inStock: doc.inStock,
    has3d: doc.has3d,
    imageUrl: doc.imageUrl,
  };
}

@Injectable()
export class StorefrontService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly search: SearchService,
  ) {}

  async searchProducts(query: SearchProductsQueryDto): Promise<SearchResultDto> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 24;
    const sort =
      query.sort === "price_asc"
        ? ["priceMinor:asc"]
        : query.sort === "price_desc"
          ? ["priceMinor:desc"]
          : query.sort === "newest"
            ? ["publishedAt:desc"]
            : undefined;

    const res = await this.search.index.search(query.q ?? "", {
      filter: buildFilter(query),
      distinct: "productId",
      facets: ["categorySlug", "colours", "materials", "styleTags", "priceMinor", "widthMm"],
      ...(sort ? { sort } : {}),
      page,
      hitsPerPage: pageSize,
    });

    const stats = res.facetStats ?? {};
    return {
      items: res.hits.map((hit) => toCard(hit as ProductSearchDoc)),
      total: res.totalHits,
      page: res.page,
      pageSize: res.hitsPerPage,
      totalPages: res.totalPages,
      facets: {
        categories: facetList(res.facetDistribution?.["categorySlug"]),
        colours: facetList(res.facetDistribution?.["colours"]),
        materials: facetList(res.facetDistribution?.["materials"]),
        styles: facetList(res.facetDistribution?.["styleTags"]),
      },
      priceRange: stats["priceMinor"]
        ? { min: stats["priceMinor"].min, max: stats["priceMinor"].max }
        : null,
      widthRange: stats["widthMm"]
        ? { min: stats["widthMm"].min, max: stats["widthMm"].max }
        : null,
    };
  }

  async suggest(text: string): Promise<SuggestionDto[]> {
    if (!text.trim()) return [];
    const res = await this.search.index.search(text, {
      distinct: "productId",
      limit: 6,
      attributesToRetrieve: ["slug", "titleEn", "titleAr", "categorySlug"],
    });
    return res.hits.map((h) => ({
      slug: h.slug,
      titleEn: h.titleEn,
      titleAr: h.titleAr,
      categorySlug: h.categorySlug,
    }));
  }

  async product(slug: string): Promise<PublicProductDto> {
    const p = await this.prisma.product.findFirst({
      where: { slug, status: "published" },
      include: {
        category: true,
        variants: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          include: { activeAsset: true },
        },
        media: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
    });
    if (!p) throw new NotFoundException("Product not found");
    return {
      id: p.id,
      slug: p.slug,
      category: toCategoryDto(p.category),
      titleEn: p.titleEn,
      titleAr: p.titleAr,
      descriptionEn: p.descriptionEn,
      descriptionAr: p.descriptionAr,
      brand: p.brand,
      placement: p.placement ?? p.category.placement,
      styleTags: p.styleTags,
      colours: p.colours,
      materials: p.materials,
      variants: p.variants.map((v) => ({
        id: v.id,
        sku: v.sku,
        nameEn: v.nameEn,
        nameAr: v.nameAr,
        priceMinor: v.priceMinor,
        currency: v.currency,
        stock: v.stock,
        widthMm: v.widthMm,
        depthMm: v.depthMm,
        heightMm: v.heightMm,
        seatHeightMm: v.seatHeightMm,
        weightG: v.weightG,
        colour: v.colour,
        material: v.material,
        modelUrls: v.activeAsset ? toAssetDto(v.activeAsset).lodUrls : [],
      })),
      media: p.media.map((m) => ({
        id: m.id,
        url: `/v1/media/${m.id}`,
        contentType: m.contentType,
        bytes: m.bytes,
        altEn: m.altEn,
        altAr: m.altAr,
        sortOrder: m.sortOrder,
      })),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  /** Batch lookup for the planner (published products only; unknown ids are omitted). */
  async variants(ids: string[]): Promise<PlannerVariantDto[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.productVariant.findMany({
      where: { id: { in: ids }, product: { status: "published" } },
      include: {
        activeAsset: true,
        product: {
          include: {
            category: true,
            media: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 1 },
          },
        },
      },
    });
    return rows.map((v) => ({
      variantId: v.id,
      productId: v.productId,
      slug: v.product.slug,
      titleEn: v.product.titleEn,
      titleAr: v.product.titleAr,
      nameEn: v.nameEn,
      nameAr: v.nameAr,
      sku: v.sku,
      categorySlug: v.product.category.slug,
      placement: v.product.placement ?? v.product.category.placement,
      widthMm: v.widthMm,
      depthMm: v.depthMm,
      heightMm: v.heightMm,
      priceMinor: v.priceMinor,
      currency: v.currency,
      stock: v.stock,
      modelUrls: v.activeAsset ? toAssetDto(v.activeAsset).lodUrls : [],
      imageUrl: v.product.media[0] ? `/v1/media/${v.product.media[0].id}` : null,
      colour: v.colour,
    }));
  }

  async sitemap(): Promise<SitemapEntryDto[]> {
    const rows = await this.prisma.product.findMany({
      where: { status: "published" },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 50_000,
    });
    return rows.map((r) => ({ slug: r.slug, updatedAt: r.updatedAt.toISOString() }));
  }
}
