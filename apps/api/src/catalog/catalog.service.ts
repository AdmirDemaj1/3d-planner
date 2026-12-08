import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import type {
  Asset3D,
  Category,
  Prisma,
  Product,
  ProductMedia,
  ProductVariant,
} from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { SearchService } from "../search/search.service.js";
import { type AssetOutcome, AssetJobs } from "../queue/asset-jobs.js";
import { type StoredObject, StorageService } from "../storage/storage.service.js";
import { detectImageType, isGlb } from "../storage/file-type.js";
import type {
  AssetDto,
  CategoryDto,
  CreateCategoryDto,
  CreateProductDto,
  CreateVariantDto,
  ListProductsQueryDto,
  MediaDto,
  ProductDto,
  ProductListDto,
  UpdateCategoryDto,
  UpdateProductDto,
  UpdateVariantDto,
  VariantDto,
} from "./dto/catalog.dto.js";

/** The single house vendor seeded by migration 0003 (ADR 0008). */
export const HOUSE_VENDOR_ID = "019b0000-0000-7000-8000-000000000001";

const variantInclude = {
  activeAsset: true,
  assets: { orderBy: { createdAt: "desc" }, take: 1 },
} satisfies Prisma.ProductVariantInclude;

const productInclude = {
  category: true,
  variants: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: variantInclude },
  media: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
} satisfies Prisma.ProductInclude;

type VariantWithAssets = ProductVariant & { activeAsset: Asset3D | null; assets: Asset3D[] };
type FullProduct = Product & {
  category: Category;
  variants: VariantWithAssets[];
  media: ProductMedia[];
};

export function slugify(text: string): string {
  return (
    text
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "product"
  );
}

export function toCategoryDto(c: Category): CategoryDto {
  return {
    id: c.id,
    slug: c.slug,
    nameEn: c.nameEn,
    nameAr: c.nameAr,
    parentId: c.parentId,
    sortOrder: c.sortOrder,
    placement: c.placement,
  };
}

export function toAssetDto(a: Asset3D): AssetDto {
  return {
    id: a.id,
    status: a.status,
    declaredMm: { width: a.declaredWidthMm, depth: a.declaredDepthMm, height: a.declaredHeightMm },
    measuredMm:
      a.measuredWidthMm !== null && a.measuredDepthMm !== null && a.measuredHeightMm !== null
        ? { width: a.measuredWidthMm, depth: a.measuredDepthMm, height: a.measuredHeightMm }
        : null,
    sourceBytes: a.sourceBytes,
    optimizedBytes: a.optimizedBytes,
    lodUrls: a.status === "ready" ? a.lodKeys.map((_, i) => `/v1/assets/${a.id}/lod/${i}.glb`) : [],
    error: a.error,
    report: a.report,
    createdAt: a.createdAt.toISOString(),
    processedAt: a.processedAt?.toISOString() ?? null,
  };
}

function toVariantDto(v: VariantWithAssets): VariantDto {
  return {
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
    sortOrder: v.sortOrder,
    activeAsset: v.activeAsset ? toAssetDto(v.activeAsset) : null,
    latestAsset: v.assets[0] ? toAssetDto(v.assets[0]) : null,
  };
}

function toMediaDto(m: ProductMedia): MediaDto {
  return {
    id: m.id,
    url: `/v1/media/${m.id}`,
    contentType: m.contentType,
    bytes: m.bytes,
    altEn: m.altEn,
    altAr: m.altAr,
    sortOrder: m.sortOrder,
  };
}

function toProductDto(p: FullProduct): ProductDto {
  return {
    id: p.id,
    slug: p.slug,
    vendorId: p.vendorId,
    category: toCategoryDto(p.category),
    titleEn: p.titleEn,
    titleAr: p.titleAr,
    descriptionEn: p.descriptionEn,
    descriptionAr: p.descriptionAr,
    brand: p.brand,
    placement: p.placement,
    effectivePlacement: p.placement ?? p.category.placement,
    styleTags: p.styleTags,
    colours: p.colours,
    materials: p.materials,
    status: p.status,
    variants: p.variants.map(toVariantDto),
    media: p.media.map(toMediaDto),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

@Injectable()
export class CatalogService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CatalogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly jobs: AssetJobs,
    private readonly search: SearchService,
  ) {
    this.jobs.onResult((assetId, outcome) => this.recordOutcome(assetId, outcome));
  }

  /** Picks up results of jobs that finished while the API was down. */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const pending = await this.prisma.asset3D.findMany({
        where: { status: "processing" },
        select: { id: true },
      });
      for (const { id } of pending) {
        const outcome = await this.jobs.lookup(id);
        if (outcome) await this.recordOutcome(id, outcome);
      }
    } catch (error) {
      this.logger.warn(`Asset reconciliation skipped: ${(error as Error).message}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Categories
  // ---------------------------------------------------------------------------

  async categories(): Promise<CategoryDto[]> {
    const rows = await this.prisma.category.findMany({
      orderBy: [{ sortOrder: "asc" }, { nameEn: "asc" }],
    });
    return rows.map(toCategoryDto);
  }

  async createCategory(dto: CreateCategoryDto): Promise<CategoryDto> {
    if (dto.parentId) await this.assertCategory(dto.parentId);
    const max = await this.prisma.category.aggregate({ _max: { sortOrder: true } });
    const created = await this.prisma.category.create({
      data: {
        slug: dto.slug,
        nameEn: dto.nameEn,
        nameAr: dto.nameAr,
        placement: dto.placement,
        parentId: dto.parentId ?? null,
        sortOrder: dto.sortOrder ?? (max._max.sortOrder ?? 0) + 1,
      },
    });
    return toCategoryDto(created);
  }

  async updateCategory(id: string, dto: UpdateCategoryDto): Promise<CategoryDto> {
    if (dto.parentId === id) throw new BadRequestException("A category cannot be its own parent");
    if (dto.parentId) await this.assertCategory(dto.parentId);
    const updated = await this.prisma.category.update({ where: { id }, data: dto });
    return toCategoryDto(updated);
  }

  async reorderCategories(ids: string[]): Promise<CategoryDto[]> {
    const [matching, total] = await Promise.all([
      this.prisma.category.count({ where: { id: { in: ids } } }),
      this.prisma.category.count(),
    ]);
    if (new Set(ids).size !== ids.length || matching !== ids.length || ids.length !== total) {
      throw new BadRequestException("Send every category id exactly once");
    }
    await this.prisma.$transaction(
      ids.map((id, i) =>
        this.prisma.category.update({ where: { id }, data: { sortOrder: i + 1 } }),
      ),
    );
    return this.categories();
  }

  async deleteCategory(id: string): Promise<void> {
    const category = await this.prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { products: true, children: true } } },
    });
    if (!category) throw new NotFoundException("Category not found");
    if (category._count.products > 0 || category._count.children > 0) {
      throw new ConflictException(
        "Move its products and sub-categories before deleting this category",
      );
    }
    await this.prisma.category.delete({ where: { id } });
  }

  // ---------------------------------------------------------------------------
  // Products
  // ---------------------------------------------------------------------------

  private async loadProduct(id: string): Promise<FullProduct> {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: productInclude,
    });
    if (!product) throw new NotFoundException("Product not found");
    return product;
  }

  async getProduct(id: string): Promise<ProductDto> {
    return toProductDto(await this.loadProduct(id));
  }

  async listProducts(query: ListProductsQueryDto): Promise<ProductListDto> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.ProductWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { titleEn: { contains: query.q, mode: "insensitive" } },
              { titleAr: { contains: query.q, mode: "insensitive" } },
              { variants: { some: { sku: { contains: query.q, mode: "insensitive" } } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: {
          category: true,
          variants: { select: { priceMinor: true, activeAssetId: true } },
        },
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.product.count({ where }),
    ]);
    return {
      items: rows.map((p) => ({
        id: p.id,
        slug: p.slug,
        titleEn: p.titleEn,
        titleAr: p.titleAr,
        status: p.status,
        category: toCategoryDto(p.category),
        variantCount: p.variants.length,
        variantsWith3d: p.variants.filter((v) => v.activeAssetId).length,
        fromPriceMinor: p.variants.length ? Math.min(...p.variants.map((v) => v.priceMinor)) : null,
        updatedAt: p.updatedAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  private async uniqueSlug(title: string, excludeId?: string): Promise<string> {
    const base = slugify(title);
    for (let attempt = 0; attempt < 20; attempt++) {
      const slug = attempt === 0 ? base : `${base}-${randomUUID().slice(0, 6)}`;
      const clash = await this.prisma.product.findUnique({ where: { slug }, select: { id: true } });
      if (!clash || clash.id === excludeId) return slug;
    }
    throw new ConflictException("Could not generate a unique slug");
  }

  private async assertCategory(categoryId: string): Promise<void> {
    const exists = await this.prisma.category.findUnique({
      where: { id: categoryId },
      select: { id: true },
    });
    if (!exists) throw new BadRequestException("Unknown category");
  }

  async createProduct(dto: CreateProductDto): Promise<ProductDto> {
    await this.assertCategory(dto.categoryId);
    const created = await this.prisma.product.create({
      data: {
        vendorId: HOUSE_VENDOR_ID,
        categoryId: dto.categoryId,
        slug: await this.uniqueSlug(dto.titleEn),
        titleEn: dto.titleEn,
        titleAr: dto.titleAr,
        descriptionEn: dto.descriptionEn ?? "",
        descriptionAr: dto.descriptionAr ?? "",
        brand: dto.brand ?? null,
        placement: dto.placement ?? null,
        styleTags: dto.styleTags ?? [],
        colours: dto.colours ?? [],
        materials: dto.materials ?? [],
      },
    });
    return this.getProduct(created.id);
  }

  async updateProduct(id: string, dto: UpdateProductDto): Promise<ProductDto> {
    const current = await this.loadProduct(id);
    if (dto.categoryId) await this.assertCategory(dto.categoryId);
    if (dto.status === "published" && current.variants.length === 0) {
      throw new BadRequestException("Add at least one variant before publishing");
    }
    await this.prisma.product.update({
      where: { id },
      data: {
        ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
        ...(dto.titleEn !== undefined ? { titleEn: dto.titleEn } : {}),
        ...(dto.titleAr !== undefined ? { titleAr: dto.titleAr } : {}),
        ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
        ...(dto.descriptionAr !== undefined ? { descriptionAr: dto.descriptionAr } : {}),
        ...(dto.brand !== undefined ? { brand: dto.brand } : {}),
        ...(dto.placement !== undefined ? { placement: dto.placement } : {}),
        ...(dto.styleTags !== undefined ? { styleTags: dto.styleTags } : {}),
        ...(dto.colours !== undefined ? { colours: dto.colours } : {}),
        ...(dto.materials !== undefined ? { materials: dto.materials } : {}),
        ...(dto.status !== undefined
          ? {
              status: dto.status,
              publishedAt:
                dto.status === "published"
                  ? current.status === "published"
                    ? undefined
                    : new Date()
                  : null,
            }
          : {}),
      },
    });
    await this.search.reindexProduct(id);
    return this.getProduct(id);
  }

  // ---------------------------------------------------------------------------
  // Variants
  // ---------------------------------------------------------------------------

  private assertSeatHeight(dto: {
    seatHeightMm?: number | undefined | null;
    heightMm: number;
  }): void {
    if (dto.seatHeightMm != null && dto.seatHeightMm > dto.heightMm) {
      throw new BadRequestException("Seat height cannot exceed the overall height");
    }
  }

  async createVariant(productId: string, dto: CreateVariantDto): Promise<ProductDto> {
    await this.loadProduct(productId);
    this.assertSeatHeight(dto);
    await this.prisma.productVariant.create({
      data: {
        productId,
        sku: dto.sku,
        nameEn: dto.nameEn ?? "",
        nameAr: dto.nameAr ?? "",
        priceMinor: dto.priceMinor,
        currency: dto.currency ?? "AED",
        stock: dto.stock,
        widthMm: dto.widthMm,
        depthMm: dto.depthMm,
        heightMm: dto.heightMm,
        seatHeightMm: dto.seatHeightMm ?? null,
        weightG: dto.weightG ?? null,
        colour: dto.colour ?? null,
        material: dto.material ?? null,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.search.reindexProduct(productId);
    return this.getProduct(productId);
  }

  async updateVariant(
    variantId: string,
    dto: UpdateVariantDto,
    actorId: string,
  ): Promise<ProductDto> {
    const current = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: { assets: { orderBy: { createdAt: "desc" }, take: 1 } },
    });
    if (!current) throw new NotFoundException("Variant not found");

    const dims = {
      widthMm: dto.widthMm ?? current.widthMm,
      depthMm: dto.depthMm ?? current.depthMm,
      heightMm: dto.heightMm ?? current.heightMm,
    };
    this.assertSeatHeight({
      seatHeightMm: dto.seatHeightMm ?? current.seatHeightMm,
      heightMm: dims.heightMm,
    });
    const resized =
      dims.widthMm !== current.widthMm ||
      dims.depthMm !== current.depthMm ||
      dims.heightMm !== current.heightMm;

    await this.prisma.productVariant.update({
      where: { id: variantId },
      data: {
        ...dto,
        ...dims,
        // The active model was normalised to the old size: it no longer fits (rule 2).
        ...(resized ? { activeAssetId: null } : {}),
      },
    });

    // Re-check the most recent upload against the new size automatically.
    const latest = current.assets[0];
    if (resized && latest) {
      await this.startProcessing(variantId, latest.sourceKey, latest.sourceBytes, dims, actorId);
    }
    await this.search.reindexProduct(current.productId);
    return this.getProduct(current.productId);
  }

  async deleteVariant(variantId: string): Promise<void> {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      select: { productId: true },
    });
    if (!variant) throw new NotFoundException("Variant not found");
    await this.prisma.productVariant.delete({ where: { id: variantId } });
    await this.search.reindexProduct(variant.productId);
  }

  // ---------------------------------------------------------------------------
  // 3D models
  // ---------------------------------------------------------------------------

  async uploadModel(variantId: string, file: Buffer, actorId: string): Promise<AssetDto> {
    if (!isGlb(file)) {
      throw new UnsupportedMediaTypeException("Upload a single binary glTF file (.glb, glTF 2.0)");
    }
    const variant = await this.prisma.productVariant.findUnique({ where: { id: variantId } });
    if (!variant) throw new NotFoundException("Variant not found");

    const uploadId = randomUUID();
    const sourceKey = `uploads/${variantId}/${uploadId}.glb`;
    await this.storage.put(sourceKey, file, "model/gltf-binary");
    return this.startProcessing(
      variantId,
      sourceKey,
      file.byteLength,
      { widthMm: variant.widthMm, depthMm: variant.depthMm, heightMm: variant.heightMm },
      actorId,
    );
  }

  private async startProcessing(
    variantId: string,
    sourceKey: string,
    sourceBytes: number,
    dims: { widthMm: number; depthMm: number; heightMm: number },
    actorId: string,
  ): Promise<AssetDto> {
    const asset = await this.prisma.asset3D.create({
      data: {
        variantId,
        sourceKey,
        sourceBytes,
        declaredWidthMm: dims.widthMm,
        declaredDepthMm: dims.depthMm,
        declaredHeightMm: dims.heightMm,
        createdById: actorId,
      },
    });
    try {
      await this.jobs.enqueue({
        assetId: asset.id,
        sourceKey,
        outputPrefix: `assets/${asset.id}/`,
        declaredMm: { width: dims.widthMm, depth: dims.depthMm, height: dims.heightMm },
      });
    } catch (error) {
      const failed = await this.prisma.asset3D.update({
        where: { id: asset.id },
        data: {
          status: "failed",
          error: "Processing queue unavailable, try again",
          processedAt: new Date(),
        },
      });
      this.logger.error(`Enqueue failed for asset ${asset.id}: ${(error as Error).message}`);
      return toAssetDto(failed);
    }
    return toAssetDto(asset);
  }

  async getAsset(id: string): Promise<AssetDto> {
    const asset = await this.prisma.asset3D.findUnique({ where: { id } });
    if (!asset) throw new NotFoundException("Asset not found");
    return toAssetDto(asset);
  }

  /** Records a worker outcome. Activates the model only if the variant still has the size it was checked against. */
  async recordOutcome(assetId: string, outcome: AssetOutcome): Promise<void> {
    const activatedFor = await this.prisma.$transaction(async (tx): Promise<string | null> => {
      const asset = await tx.asset3D.findUnique({
        where: { id: assetId },
        include: { variant: true },
      });
      if (!asset || asset.status !== "processing") return null; // unknown or already recorded

      if (outcome.kind === "failed") {
        await tx.asset3D.update({
          where: { id: assetId },
          data: {
            status: "failed",
            error: `Processing failed: ${outcome.error}`,
            processedAt: new Date(),
          },
        });
        return null;
      }
      const { result } = outcome;
      await tx.asset3D.update({
        where: { id: assetId },
        data: {
          status: result.status,
          error: result.status === "rejected" ? (result.reason ?? "Rejected") : null,
          measuredWidthMm: result.measuredMm?.width ?? null,
          measuredDepthMm: result.measuredMm?.depth ?? null,
          measuredHeightMm: result.measuredMm?.height ?? null,
          optimizedKey: result.optimizedKey ?? null,
          optimizedBytes: result.optimizedBytes ?? null,
          lodKeys: result.lodKeys,
          report: result.report as Prisma.InputJsonValue,
          processedAt: new Date(),
        },
      });
      const v = asset.variant;
      const sameSize =
        v.widthMm === asset.declaredWidthMm &&
        v.depthMm === asset.declaredDepthMm &&
        v.heightMm === asset.declaredHeightMm;
      if (result.status === "ready" && sameSize) {
        await tx.productVariant.update({ where: { id: v.id }, data: { activeAssetId: assetId } });
        return v.productId;
      }
      return null;
    });
    // "Has 3D" is a search facet.
    if (activatedFor) await this.search.reindexProduct(activatedFor);
  }

  /** A processed model for the planner/viewer. Only "ready" assets are served. */
  async lod(assetId: string, level: number): Promise<StoredObject> {
    const asset = await this.prisma.asset3D.findUnique({ where: { id: assetId } });
    const key = asset?.status === "ready" ? asset.lodKeys[level] : undefined;
    if (!key) throw new NotFoundException("Model not found");
    return this.storage.get(key);
  }

  // ---------------------------------------------------------------------------
  // Media
  // ---------------------------------------------------------------------------

  async addMedia(
    productId: string,
    file: Buffer,
    alt: { altEn?: string; altAr?: string },
  ): Promise<ProductDto> {
    const type = detectImageType(file);
    if (!type) throw new UnsupportedMediaTypeException("Upload a PNG, JPEG or WebP image");
    await this.loadProduct(productId);
    const id = randomUUID();
    const key = `media/${productId}/${id}.${type.ext}`;
    await this.storage.put(key, file, type.mime);
    const count = await this.prisma.productMedia.count({ where: { productId } });
    await this.prisma.productMedia.create({
      data: {
        id,
        productId,
        key,
        contentType: type.mime,
        bytes: file.byteLength,
        altEn: alt.altEn ?? "",
        altAr: alt.altAr ?? "",
        sortOrder: count,
      },
    });
    await this.search.reindexProduct(productId);
    return this.getProduct(productId);
  }

  async deleteMedia(mediaId: string): Promise<void> {
    const media = await this.prisma.productMedia.findUnique({
      where: { id: mediaId },
      select: { productId: true },
    });
    if (!media) throw new NotFoundException("Image not found");
    await this.prisma.productMedia.delete({ where: { id: mediaId } });
    await this.search.reindexProduct(media.productId);
  }

  async media(mediaId: string): Promise<StoredObject> {
    const media = await this.prisma.productMedia.findUnique({ where: { id: mediaId } });
    if (!media) throw new NotFoundException("Image not found");
    return this.storage.get(media.key);
  }
}
