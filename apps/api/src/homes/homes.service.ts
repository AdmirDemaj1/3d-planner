import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import type { Scene } from "@homecraft/scene-schema";
import { ErrorCode } from "../common/error-response.js";
import type { Design, Prisma, SamplePlan } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { buildPlan } from "../samples/plan-builder.js";
import { SAMPLE_SPECS } from "../samples/sample-specs.js";
import type {
  CreateHomeDto,
  CreateSampleDto,
  DesignDto,
  DesignSummaryDto,
  HomeDto,
  SampleSummaryDto,
  SaveResultDto,
  UpdateSampleDto,
} from "./homes.dto.js";
import { blankScene, sceneAreaMm2, sceneRoomCount, validateScene } from "./scene-validation.js";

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
    return this.getHome(ownerId, home.id);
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
    return {
      revision: saved.revision,
      updatedAt: saved.updatedAt.toISOString(),
      areaMm2: sceneAreaMm2(scene),
    };
  }
}
