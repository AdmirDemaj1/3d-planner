import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { randomBytes } from "node:crypto";
import type { Scene } from "@homecraft/scene-schema";
import { ErrorCode } from "../common/error-response.js";
import type { Design, Prisma, SamplePlan } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { buildPlan } from "../samples/plan-builder.js";
import { SAMPLE_SPECS } from "../samples/sample-specs.js";
import type {
  BomDto,
  BomLineDto,
  CreateHomeDto,
  CreateSampleDto,
  DesignDto,
  DesignSummaryDto,
  DesignVersionDetailDto,
  DesignVersionDto,
  HomeDto,
  SampleSummaryDto,
  SaveResultDto,
  SharedDesignDto,
  UpdateSampleDto,
} from "./homes.dto.js";
import { blankScene, sceneAreaMm2, sceneRoomCount, validateScene } from "./scene-validation.js";
import { recordVersion } from "./design-history.js";

const json = (scene: Scene) => scene as unknown as Prisma.InputJsonValue;

function designSummary(d: Design): DesignSummaryDto {
  const scene = d.scene as unknown as Scene;
  return {
    id: d.id,
    name: d.name,
    status: d.status,
    revision: d.revision,
    areaMm2: sceneAreaMm2(scene),
    roomCount: sceneRoomCount(scene),
    updatedAt: d.updatedAt.toISOString(),
  };
}

function sampleSummary(s: SamplePlan): SampleSummaryDto {
  return {
    id: s.id,
    slug: s.slug,
    nameEn: s.nameEn,
    nameAr: s.nameAr,
    type: s.type,
    areaMm2: s.areaMm2,
    roomCount: sceneRoomCount(s.scene as unknown as Scene),
    published: s.published,
    sortOrder: s.sortOrder,
    scene: s.scene as Record<string, unknown>,
  };
}

@Injectable()
export class HomesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(HomesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Seeds sample plans that do not exist yet (admins' edits to existing ones are kept). */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const existing = new Set(
        (await this.prisma.samplePlan.findMany({ select: { slug: true } })).map((s) => s.slug),
      );
      let created = 0;
      for (const [index, spec] of SAMPLE_SPECS.entries()) {
        if (existing.has(spec.slug)) continue;
        const scene = buildPlan(spec.plan);
        await this.prisma.samplePlan.create({
          data: {
            slug: spec.slug,
            nameEn: spec.nameEn,
            nameAr: spec.nameAr,
            type: spec.type,
            areaMm2: sceneAreaMm2(scene),
            scene: json(scene),
            sortOrder: index + 1,
          },
        });
        created++;
      }
      if (created) this.logger.log(`Seeded ${created} sample plans`);
    } catch (error) {
      this.logger.error(`Sample plan seeding failed: ${(error as Error).message}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Samples
  // ---------------------------------------------------------------------------

  async samples(includeUnpublished = false): Promise<SampleSummaryDto[]> {
    const rows = await this.prisma.samplePlan.findMany({
      where: includeUnpublished ? {} : { published: true },
      orderBy: [{ sortOrder: "asc" }, { nameEn: "asc" }],
    });
    return rows.map(sampleSummary);
  }

  async sample(slug: string, includeUnpublished = false): Promise<SampleSummaryDto> {
    const row = await this.prisma.samplePlan.findUnique({ where: { slug } });
    if (!row || (!row.published && !includeUnpublished))
      throw new NotFoundException("Sample plan not found");
    return sampleSummary(row);
  }

  async createSample(dto: CreateSampleDto): Promise<SampleSummaryDto> {
    const scene = blankScene();
    const max = await this.prisma.samplePlan.aggregate({ _max: { sortOrder: true } });
    const row = await this.prisma.samplePlan.create({
      data: {
        ...dto,
        areaMm2: 0,
        scene: json(scene),
        published: false,
        sortOrder: (max._max.sortOrder ?? 0) + 1,
      },
    });
    return sampleSummary(row);
  }

  async updateSample(id: string, dto: UpdateSampleDto): Promise<SampleSummaryDto> {
    const row = await this.prisma.samplePlan.update({ where: { id }, data: dto });
    return sampleSummary(row);
  }

  async saveSampleScene(id: string, input: unknown): Promise<SaveResultDto> {
    const scene = validateScene(input);
    const row = await this.prisma.samplePlan.update({
      where: { id },
      data: { scene: json(scene), areaMm2: sceneAreaMm2(scene) },
    });
    return { revision: 1, updatedAt: row.updatedAt.toISOString(), areaMm2: row.areaMm2 };
  }

  async deleteSample(id: string): Promise<void> {
    const result = await this.prisma.samplePlan.deleteMany({ where: { id } });
    if (result.count === 0) throw new NotFoundException("Sample plan not found");
  }

  // ---------------------------------------------------------------------------
  // Homes (owner-only; other people's homes are 404)
  // ---------------------------------------------------------------------------

  private async ownHome(ownerId: string, id: string) {
    const home = await this.prisma.home.findFirst({
      where: { id, ownerId },
      include: { designs: { orderBy: { createdAt: "asc" } }, sample: { select: { slug: true } } },
    });
    if (!home) throw new NotFoundException("Home not found");
    return home;
  }

  private toHomeDto(home: Awaited<ReturnType<HomesService["ownHome"]>>): HomeDto {
    return {
      id: home.id,
      name: home.name,
      source: home.source,
      sampleSlug: home.sample?.slug ?? null,
      designs: home.designs.map(designSummary),
      createdAt: home.createdAt.toISOString(),
      updatedAt: home.updatedAt.toISOString(),
    };
  }

  async listHomes(ownerId: string): Promise<HomeDto[]> {
    const homes = await this.prisma.home.findMany({
      where: { ownerId },
      include: { designs: { orderBy: { createdAt: "asc" } }, sample: { select: { slug: true } } },
      orderBy: { updatedAt: "desc" },
    });
    return homes.map((h) => this.toHomeDto(h));
  }

  async getHome(ownerId: string, id: string): Promise<HomeDto> {
    return this.toHomeDto(await this.ownHome(ownerId, id));
  }

  /** Creates a home with its first design: a copy of a sample plan, or a blank plan. */
  async createHome(ownerId: string, dto: CreateHomeDto): Promise<HomeDto> {
    let sample: SamplePlan | null = null;
    if (dto.sampleSlug) {
      sample = await this.prisma.samplePlan.findUnique({ where: { slug: dto.sampleSlug } });
      if (!sample || !sample.published) throw new NotFoundException("Sample plan not found");
    }
    // Re-validate: a copy is the shopper's own from now on and must satisfy the current schema.
    const scene = sample ? validateScene(sample.scene) : blankScene();
    const home = await this.prisma.home.create({
      data: {
        ownerId,
        name: dto.name,
        source: sample ? "sample" : "blank",
        sampleId: sample?.id ?? null,
        designs: {
          create: { name: "Main design", schemaVersion: scene.schemaVersion, scene: json(scene) },
        },
      },
    });
    await this.recordCreated(home.id);
    return this.getHome(ownerId, home.id);
  }

  /** Creates a home from a scene built elsewhere (e.g. an accepted plan recognition). The scene
   * is validated here like every other save. */
  async createHomeWithScene(
    ownerId: string,
    name: string,
    source: "upload" | "photos",
    input: unknown,
  ): Promise<HomeDto> {
    const scene = validateScene(input);
    const home = await this.prisma.home.create({
      data: {
        ownerId,
        name,
        source,
        designs: {
          create: { name: "Main design", schemaVersion: scene.schemaVersion, scene: json(scene) },
        },
      },
    });
    await this.recordCreated(home.id);
    return this.getHome(ownerId, home.id);
  }

  /** The first history entry of a new home's designs: what it started from. */
  private async recordCreated(homeId: string): Promise<void> {
    const designs = await this.prisma.design.findMany({ where: { homeId } });
    for (const d of designs)
      await recordVersion(this.prisma, d.id, d.scene as unknown as Scene, d.revision, "created");
  }

  async renameHome(ownerId: string, id: string, name: string): Promise<HomeDto> {
    await this.ownHome(ownerId, id);
    await this.prisma.home.update({ where: { id }, data: { name } });
    return this.getHome(ownerId, id);
  }

  async deleteHome(ownerId: string, id: string): Promise<void> {
    const result = await this.prisma.home.deleteMany({ where: { id, ownerId } });
    if (result.count === 0) throw new NotFoundException("Home not found");
  }

  // ---------------------------------------------------------------------------
  // Designs
  // ---------------------------------------------------------------------------

  private async ownDesign(ownerId: string, id: string) {
    const design = await this.prisma.design.findFirst({
      where: { id, home: { ownerId } },
      include: { home: { select: { name: true } } },
    });
    if (!design) throw new NotFoundException("Design not found");
    return design;
  }

  async getDesign(ownerId: string, id: string): Promise<DesignDto> {
    const d = await this.ownDesign(ownerId, id);
    return {
      id: d.id,
      homeId: d.homeId,
      homeName: d.home.name,
      name: d.name,
      status: d.status,
      revision: d.revision,
      scene: d.scene as Record<string, unknown>,
      updatedAt: d.updatedAt.toISOString(),
    };
  }

  async renameDesign(ownerId: string, id: string, name: string): Promise<DesignDto> {
    await this.ownDesign(ownerId, id);
    await this.prisma.design.update({ where: { id }, data: { name } });
    return this.getDesign(ownerId, id);
  }

  /**
   * Saves a scene (autosave). Optimistic locking: the save only applies if `baseRevision` is still
   * the latest, so two tabs editing the same design cannot silently overwrite each other.
   */
  async saveScene(
    ownerId: string,
    id: string,
    input: unknown,
    baseRevision: number,
    /** Restores record their own history entry instead of an autosave. */
    history: "autosave" | "none" = "autosave",
  ): Promise<SaveResultDto> {
    const design = await this.ownDesign(ownerId, id);
    const scene = validateScene(input);
    const updated = await this.prisma.design.updateMany({
      where: { id, revision: baseRevision },
      data: {
        scene: json(scene),
        schemaVersion: scene.schemaVersion,
        revision: { increment: 1 },
      },
    });
    if (updated.count === 0) {
      const current = await this.prisma.design.findUniqueOrThrow({
        where: { id },
        select: { revision: true },
      });
      throw new ConflictException({
        code: ErrorCode.REVISION_CONFLICT,
        message: "This design was changed elsewhere. Reload to get the latest version.",
        details: { revision: current.revision },
      });
    }
    // Touch the home so "My homes" sorts by last edit.
    await this.prisma.home.update({
      where: { id: design.homeId },
      data: { updatedAt: new Date() },
    });
    const saved = await this.prisma.design.findUniqueOrThrow({ where: { id } });
    if (history === "autosave")
      await recordVersion(this.prisma, id, scene, saved.revision, "autosave");
    return {
      revision: saved.revision,
      updatedAt: saved.updatedAt.toISOString(),
      areaMm2: sceneAreaMm2(scene),
    };
  }

  // ---------------------------------------------------------------------------
  // History, restore and copies (Sprint 13)
  // ---------------------------------------------------------------------------

  async versions(ownerId: string, id: string): Promise<DesignVersionDto[]> {
    await this.ownDesign(ownerId, id);
    const rows = await this.prisma.designVersion.findMany({
      where: { designId: id },
      orderBy: { createdAt: "desc" },
      omit: { scene: true },
    });
    return rows.map((v) => ({
      id: v.id,
      revision: v.revision,
      reason: v.reason as DesignVersionDto["reason"],
      itemCount: v.itemCount,
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
    }));
  }

  async version(ownerId: string, id: string, versionId: string): Promise<DesignVersionDetailDto> {
    await this.ownDesign(ownerId, id);
    const v = await this.prisma.designVersion.findFirst({ where: { id: versionId, designId: id } });
    if (!v) throw new NotFoundException("Version not found");
    return {
      id: v.id,
      revision: v.revision,
      reason: v.reason as DesignVersionDto["reason"],
      itemCount: v.itemCount,
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
      scene: v.scene as Record<string, unknown>,
    };
  }

  /**
   * Restores a snapshot as the design's new revision. The current state is kept in the history
   * first ("before_restore"), so a restore can itself be undone.
   */
  async restore(
    ownerId: string,
    id: string,
    versionId: string,
    baseRevision: number,
  ): Promise<SaveResultDto> {
    const design = await this.ownDesign(ownerId, id);
    const v = await this.prisma.designVersion.findFirst({ where: { id: versionId, designId: id } });
    if (!v) throw new NotFoundException("Version not found");
    // Re-validate: the snapshot may predate a schema change.
    const scene = validateScene(v.scene);
    if (design.revision === baseRevision)
      await recordVersion(
        this.prisma,
        id,
        design.scene as unknown as Scene,
        design.revision,
        "before_restore",
      );
    const result = await this.saveScene(ownerId, id, scene, baseRevision, "none");
    await recordVersion(this.prisma, id, scene, result.revision, "restore");
    return result;
  }

  /** A copy of one of the shopper's designs, in the same home ("<name> (copy)"). */
  async duplicate(ownerId: string, id: string): Promise<DesignSummaryDto> {
    const d = await this.ownDesign(ownerId, id);
    const scene = validateScene(d.scene);
    const copy = await this.prisma.design.create({
      data: {
        homeId: d.homeId,
        name: `${d.name} (copy)`.slice(0, 120),
        schemaVersion: scene.schemaVersion,
        scene: json(scene),
      },
    });
    await recordVersion(this.prisma, copy.id, scene, copy.revision, "created");
    return designSummary(copy);
  }

  /**
   * "Duplicate this design" from a shared link: a new home of the signed-in shopper with a copy
   * of the design. Placeholders of the original owner's own items stay as blocks of the same size,
   * but lose the link to that owner's private library.
   */
  async copyShared(ownerId: string, token: string): Promise<HomeDto> {
    const design = token
      ? await this.prisma.design.findUnique({
          where: { shareToken: token },
          include: { home: { select: { name: true } } },
        })
      : null;
    if (!design)
      throw new NotFoundException("This link is not valid (it may have been turned off)");
    const original = design.scene as unknown as Scene;
    const scene = validateScene({
      ...original,
      floors: original.floors.map((f) => ({
        ...f,
        items: f.items.map((i) => {
          if (!i.custom) return i;
          const { ownItemId: _private, ...custom } = i.custom;
          return { ...i, custom };
        }),
      })),
    });
    const home = await this.prisma.home.create({
      data: {
        ownerId,
        name: design.home.name.slice(0, 120),
        source: "shared",
        designs: {
          create: { name: design.name, schemaVersion: scene.schemaVersion, scene: json(scene) },
        },
      },
    });
    await this.recordCreated(home.id);
    return this.getHome(ownerId, home.id);
  }

  // ---------------------------------------------------------------------------
  // Bill of materials and sharing (Sprint 7)
  // ---------------------------------------------------------------------------

  /**
   * Bill of materials with live prices and stock: what "Add whole design to cart" will buy.
   * Items whose product is unpublished or deleted are listed as unavailable, never priced.
   */
  async bom(ownerId: string, id: string): Promise<BomDto> {
    const design = await this.ownDesign(ownerId, id);
    const scene = design.scene as unknown as Scene;
    const counts = new Map<string, number>();
    for (const item of scene.floors.flatMap((f) => f.items)) {
      // Shoppers' own items are never priced or sold.
      if (!item.variantId) continue;
      counts.set(item.variantId, (counts.get(item.variantId) ?? 0) + 1);
    }
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: [...counts.keys()] } },
      include: {
        product: {
          include: { vendor: { select: { id: true, legalName: true, tradeName: true } } },
        },
      },
    });
    const byId = new Map(variants.map((v) => [v.id, v]));

    const lines: BomLineDto[] = [...counts.entries()].map(([variantId, quantity]) => {
      const v = byId.get(variantId);
      if (!v || v.product.status !== "published") {
        return {
          variantId,
          productId: v?.productId ?? null,
          slug: v?.product.slug ?? null,
          titleEn: v?.product.titleEn ?? "Unavailable product",
          titleAr: v?.product.titleAr ?? "منتج غير متاح",
          variantNameEn: v?.nameEn ?? "",
          variantNameAr: v?.nameAr ?? "",
          sku: v?.sku ?? null,
          quantity,
          unitPriceMinor: 0,
          lineTotalMinor: 0,
          currency: v?.currency ?? "AED",
          stock: 0,
          status: "unavailable" as const,
          vendorId: v?.product.vendorId ?? null,
        };
      }
      const status =
        v.stock === 0 ? "out_of_stock" : v.stock < quantity ? "insufficient_stock" : "in_stock";
      return {
        variantId,
        productId: v.productId,
        slug: v.product.slug,
        titleEn: v.product.titleEn,
        titleAr: v.product.titleAr,
        variantNameEn: v.nameEn,
        variantNameAr: v.nameAr,
        sku: v.sku,
        quantity,
        unitPriceMinor: v.priceMinor,
        lineTotalMinor: v.priceMinor * quantity,
        currency: v.currency,
        stock: v.stock,
        status,
        vendorId: v.product.vendorId,
      };
    });
    lines.sort((a, b) => b.lineTotalMinor - a.lineTotalMinor);

    const buyable = lines.filter((l) => l.status === "in_stock");
    const vendors = new Map<
      string,
      { vendorId: string; vendorName: string; itemCount: number; subtotalMinor: number }
    >();
    for (const l of buyable) {
      const v = byId.get(l.variantId)!.product.vendor;
      const entry = vendors.get(v.id) ?? {
        vendorId: v.id,
        vendorName: v.tradeName ?? v.legalName,
        itemCount: 0,
        subtotalMinor: 0,
      };
      entry.itemCount += l.quantity;
      entry.subtotalMinor += l.lineTotalMinor;
      vendors.set(v.id, entry);
    }
    return {
      lines,
      vendors: [...vendors.values()],
      itemCount: [...counts.values()].reduce((a, b) => a + b, 0),
      subtotalMinor: buyable.reduce((sum, l) => sum + l.lineTotalMinor, 0),
      currency: lines[0]?.currency ?? "AED",
      allAvailable: lines.every((l) => l.status === "in_stock"),
    };
  }

  /** Creates (or returns) the read-only share token. */
  async share(ownerId: string, id: string): Promise<{ token: string }> {
    const design = await this.ownDesign(ownerId, id);
    if (design.shareToken) return { token: design.shareToken };
    const token = randomBytes(18).toString("base64url");
    await this.prisma.design.update({ where: { id }, data: { shareToken: token } });
    return { token };
  }

  async unshare(ownerId: string, id: string): Promise<void> {
    await this.ownDesign(ownerId, id);
    await this.prisma.design.update({ where: { id }, data: { shareToken: null } });
  }

  async shared(token: string): Promise<SharedDesignDto> {
    const design = token
      ? await this.prisma.design.findUnique({
          where: { shareToken: token },
          include: { home: { select: { name: true } } },
        })
      : null;
    if (!design)
      throw new NotFoundException("This link is not valid (it may have been turned off)");
    return {
      designName: design.name,
      homeName: design.home.name,
      scene: design.scene as Record<string, unknown>,
      updatedAt: design.updatedAt.toISOString(),
    };
  }
}
